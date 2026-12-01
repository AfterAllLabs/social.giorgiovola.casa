import { and, asc, count, desc, eq, inArray, isNotNull, sql, type SQL } from 'drizzle-orm';
import type { Gif, ImageSize, Post, Song, User, VoiceNote } from '#lib/types.js';
import { extractHashtags } from '#lib/hashtags.js';
import { announcePost } from './discord.js';
import { db, follows, likes, polls, post_hashtags, posts, regiorgs, users } from './db/index.js';
import type { PollInput } from './validation.js';
import { imagesOfPostTrees, removeUploads } from './images.js';
import { linkedPosts } from './linkedPosts.js';
import { linkedSongs } from './linkedSongs.js';
import { linkPreviews, warmLinkPreview } from './linkPreviews.js';
import {
	markActedOnPost,
	onLike,
	onPostCreated,
	onRegiorg,
	onUnlike,
	onUnregiorg,
	type Notification
} from './notify.js';
import { publishDeleted, publishLikes, publishPost, publishRegiorg } from './realtime.js';

export type GetPostsOptions = {
	loggedUser?: Pick<User, 'id'> | null;
	reply_to?: number | null;
	postId?: number | null;
	fromUser?: (Partial<User> & (Pick<User, 'id'> | Pick<User, 'username'>)) | null;
	excludeReplies?: boolean;
	/** leave out the posts pinned to the home timeline (shown separately) */
	excludeTimelinePinned?: boolean;
	/** only posts by profiles this user follows, and their own */
	followedBy?: number | null;
	/** only posts with this (normalized) hashtag, replies included */
	hashtag?: string | null;
	/** only posts with a greater id */
	afterId?: number | null;
	/** any other filter */
	where?: SQL;
	order?: 'ASC' | 'DESC';
	/** replies that ratio their parent come first (then `order`) */
	ratioFirst?: boolean;
	limit?: number;
	offset?: number;
};

export async function getPosts({
	loggedUser,
	reply_to,
	postId,
	fromUser,
	excludeReplies,
	excludeTimelinePinned,
	followedBy,
	hashtag,
	afterId,
	where,
	order,
	ratioFirst,
	limit,
	offset
}: GetPostsOptions) {
	const filters: (SQL | undefined)[] = [
		reply_to != null ? eq(posts.reply_to, reply_to) : undefined,
		postId != null ? eq(posts.id, postId) : undefined,
		fromUser?.id
			? eq(users.id, fromUser.id)
			: fromUser?.username
			? eq(users.username, fromUser.username)
			: undefined,
		excludeReplies ? sql`${posts.reply_to} IS NULL` : undefined,
		excludeTimelinePinned ? sql`${posts.timeline_pinned_at} IS NULL` : undefined,
		followedBy != null
			? sql`(${posts.user_id} = ${followedBy} OR ${posts.user_id} IN (
					SELECT ${follows.followed_id} FROM ${follows} WHERE ${follows.follower_id} = ${followedBy}
				))`
			: undefined,
		hashtag != null
			? sql`${posts.id} IN (
					SELECT ${post_hashtags.post_id} FROM ${post_hashtags} WHERE ${post_hashtags.tag} = ${hashtag}
				)`
			: undefined,
		afterId != null ? sql`${posts.id} > ${afterId}` : undefined,
		where
	];

	const query = db
		.select({
			content: posts.content,
			images: posts.images,
			image_sizes: posts.image_sizes,
			gif: posts.gif,
			audio: posts.audio,
			song: posts.song,
			id: posts.id,
			created_at: posts.created_at,
			edited_at: posts.edited_at,
			user: sql<Post['user']>`jsonb_build_object(
				'id', ${users.id},
				'name', ${users.name},
				'username', ${users.username},
				'avatar', ${users.avatar},
				'bot', ${users.bot},
				'created_at', ${users.created_at}
			)`,
			likes: count(likes.post_id),
			// correlated subqueries: the table names are written out so they can't be mis-qualified
			replies_count: sql<number>`(SELECT COUNT(*)::int FROM posts AS p WHERE p.reply_to = posts.id)`,
			regiorgs: sql<number>`(SELECT COUNT(*)::int FROM regiorgs r WHERE r.post_id = posts.id)`,
			pinned: sql<boolean>`EXISTS (SELECT 1 FROM users pu WHERE pu.pinned_post_id = posts.id)`,
			timeline_pinned: sql<boolean>`(${posts.timeline_pinned_at} IS NOT NULL)`,
			quotes: sql<number>`(SELECT COUNT(*)::int FROM posts AS p WHERE p.quote_of = posts.id)`,
			quote: sql<Post['quote']>`CASE WHEN posts.is_quote THEN COALESCE((
				SELECT jsonb_build_object(
					'id', p.id,
					'content', p.content,
					'images', p.images,
					'image_sizes', p.image_sizes,
					'gif', p.gif,
					'audio', p.audio,
					'song', p.song,
					'created_at', p.created_at,
					'is_quote', p.is_quote,
					'user', jsonb_build_object('username', u.username, 'name', u.name, 'avatar', u.avatar)
				)
				FROM posts p INNER JOIN users u ON p.user_id = u.id
				WHERE p.id = posts.quote_of
			), '{"deleted": true}'::jsonb) END`,
			poll: sql<Post['poll']>`(
				SELECT jsonb_build_object(
					'options', to_jsonb(pl.options),
					'votes', (
						SELECT jsonb_agg((
							SELECT COUNT(*)::int FROM poll_votes v WHERE v.post_id = pl.post_id AND v.option = o.i - 1
						) ORDER BY o.i)
						FROM generate_series(1, cardinality(pl.options)) AS o(i)
					),
					'ends_at', pl.ends_at,
					'closed', pl.ends_at <= NOW(),
					'voted', ${
						loggedUser
							? sql`(SELECT v.option FROM poll_votes v WHERE v.post_id = pl.post_id AND v.user_id = ${loggedUser.id})`
							: sql`NULL::int`
					}
				)
				FROM polls pl
				WHERE pl.post_id = posts.id
			)`,
			reply_to: sql<Post['reply_to']>`(
				SELECT jsonb_build_object(
					'username', u.username,
					'id', p.id,
					'likes', (SELECT COUNT(*)::int FROM likes l WHERE l.post_id = p.id)
				)
				FROM posts p INNER JOIN users u ON p.user_id = u.id
				WHERE p.id = posts.reply_to
			)`,
			...(loggedUser
				? {
						liked: sql<boolean>`COALESCE(BOOL_OR(${likes.user_id} = ${loggedUser.id}), false)`,
						regiorged: sql<boolean>`EXISTS (
							SELECT 1 FROM regiorgs r WHERE r.post_id = posts.id AND r.user_id = ${loggedUser.id}
						)`
				  }
				: {})
		})
		.from(posts)
		.innerJoin(users, eq(posts.user_id, users.id))
		.leftJoin(likes, eq(posts.id, likes.post_id))
		.where(and(...filters))
		.groupBy(posts.id, users.id)
		.$dynamic();

	const ordering: SQL[] = [];
	if (ratioFirst)
		ordering.push(
			desc(
				sql`COUNT(${likes.post_id}) > (SELECT COUNT(*) FROM likes l WHERE l.post_id = posts.reply_to)
					AND posts.user_id IS DISTINCT FROM (SELECT p.user_id FROM posts p WHERE p.id = posts.reply_to)`
			)
		);
	if (order === 'ASC') ordering.push(asc(posts.created_at));
	else if (order === 'DESC') ordering.push(desc(posts.created_at));
	if (ordering.length) query.orderBy(...ordering);
	if (limit != null) query.limit(limit);
	if (offset != null) query.offset(offset);

	return withLinkedPosts((await query) as unknown as Post[]);
}

/**
 * Fills `linked_post`, except on a post that already quotes one or links to itself,
 * `link_preview` (the first external link) and `link_song` (that link, when it is a Deezer track
 * and the post has no song of its own).
 */
async function withLinkedPosts(found: Post[]): Promise<Post[]> {
	const [linked, previews, songs] = await Promise.all([
		linkedPosts(found.map((post) => (post.quote ? '' : post.content))),
		linkPreviews(found.map((post) => post.content)),
		linkedSongs(found.map((post) => (post.song || post.poll ? '' : post.content)))
	]);
	return found.map((post, i) => ({
		...post,
		linked_post: linked[i]?.id === post.id ? null : linked[i],
		link_preview: previews[i],
		link_song: songs[i]
	}));
}

export const MAX_ANCESTORS = 50;

/**
 * The posts a reply answers, up its thread: the root first, its own parent last. At most `limit`
 * of the nearest ones; when the chain is longer the first one still has a `reply_to`. Null when
 * the post doesn't exist. Deleting a post deletes its replies, so the chain has no holes.
 */
export async function getAncestors(
	postId: number,
	loggedUser: Pick<User, 'id'> | null,
	limit: number
): Promise<Post[] | null> {
	// one walk up the reply_to links, bounded by the depth so it always ends
	const chain = await db.execute<{ id: number; depth: number }>(sql`
		WITH RECURSIVE chain(id, reply_to, depth) AS (
			SELECT p.id, p.reply_to, 0 FROM posts p WHERE p.id = ${postId}
			UNION ALL
			SELECT p.id, p.reply_to, c.depth + 1
			FROM posts p INNER JOIN chain c ON p.id = c.reply_to
			WHERE c.depth < ${limit}
		)
		SELECT id, depth FROM chain`);
	if (!chain.some((row) => row.depth === 0)) return null;
	const depths = new Map(chain.filter((row) => row.depth > 0).map((row) => [row.id, row.depth]));
	if (!depths.size) return [];
	const found = await getPosts({ loggedUser, where: inArray(posts.id, [...depths.keys()]) });
	return found.sort((a, b) => (depths.get(b.id) ?? 0) - (depths.get(a.id) ?? 0));
}

export type TimelineOptions = {
	loggedUser?: Pick<User, 'id'> | null;
	/** whose posts and regiorgs: a condition on a user id column */
	authors: (userId: SQL) => SQL;
	/** leave out their replies (regiorged replies still show) */
	excludeReplies?: boolean;
	/** leave this post out (the pinned post, shown separately) */
	excludeId?: number | null;
	/** leave out the posts pinned to the home timeline (shown separately) */
	excludeTimelinePinned?: boolean;
	limit: number;
	offset?: number;
};

/**
 * The posts of some profiles mixed with the posts they regiorged, newest first. A post shows
 * once, at its latest regiorg or when it was posted, whichever is newer, and carries who
 * regiorged it (`regiorged_by`) when that regiorg is why it is there.
 */
export async function getTimeline({
	loggedUser,
	authors,
	excludeReplies,
	excludeId,
	excludeTimelinePinned,
	limit,
	offset = 0
}: TimelineOptions) {
	const exclusions = [
		excludeId != null ? sql`t.post_id <> ${excludeId}` : undefined,
		excludeTimelinePinned
			? sql`t.post_id NOT IN (SELECT id FROM posts WHERE timeline_pinned_at IS NOT NULL)`
			: undefined
	].filter((c) => c !== undefined);
	const entries = (await db.execute(sql`
		SELECT t.post_id, u.username, u.name, t.regiorgers
		FROM (
			SELECT DISTINCT ON (e.post_id) e.post_id, e.regiorger_id, e.at,
				COUNT(e.regiorger_id) OVER (PARTITION BY e.post_id)::int AS regiorgers
			FROM (
				SELECT p.id AS post_id, NULL::int AS regiorger_id, p.created_at AS at
				FROM posts p
				WHERE ${authors(sql`p.user_id`)} ${excludeReplies ? sql`AND p.reply_to IS NULL` : sql``}
				UNION ALL
				SELECT r.post_id, r.user_id, r.created_at
				FROM regiorgs r
				WHERE ${authors(sql`r.user_id`)}
			) e
			ORDER BY e.post_id, e.at DESC
		) t
		LEFT JOIN users u ON u.id = t.regiorger_id
		${exclusions.length ? sql`WHERE ${sql.join(exclusions, sql` AND `)}` : sql``}
		ORDER BY t.at DESC, t.post_id DESC
		LIMIT ${limit} OFFSET ${offset}
	`)) as unknown as {
		post_id: number;
		username: string | null;
		name: string | null;
		regiorgers: number;
	}[];
	if (entries.length === 0) return [];

	const found = await getPosts({
		loggedUser,
		where: inArray(
			posts.id,
			entries.map((e) => e.post_id)
		)
	});
	const byId = new Map(found.map((p) => [p.id, p]));
	return entries.flatMap((e): Post[] => {
		const post = byId.get(e.post_id);
		if (!post) return [];
		const regiorged_by = e.username
			? { username: e.username, name: e.name ?? e.username, others: e.regiorgers - 1 }
			: null;
		return [{ ...post, regiorged_by }];
	});
}

/** The profiles `userId` follows and itself, as a timeline `authors` condition. */
export const followedAuthors = (userId: number) => (column: SQL) =>
	sql`(${column} = ${userId} OR ${column} IN (
		SELECT ${follows.followed_id} FROM ${follows} WHERE ${follows.follower_id} = ${userId}
	))`;

/**
 * Checks the `reply_to` and `quote_of` of a new post: an error message and status, or null when
 * they are fine. A post can't both reply and quote.
 */
export async function checkPostRefs(reply_to: number | null, quote_of: number | null) {
	if (reply_to !== null && quote_of !== null)
		return { status: 400, message: "A post can't both reply and quote" };
	const ref = reply_to ?? quote_of;
	if (ref === null) return null;
	const found = await db.select({ id: posts.id }).from(posts).where(eq(posts.id, ref));
	return found.length === 0 ? { status: 404, message: 'Post not found' } : null;
}

/**
 * Writes a post (or a reply, when `reply_to` is set, or a quote regiorg, when `quote_of` is set)
 * by `user` with its hashtags and poll, then tells everyone about it. The input must already be
 * validated (see checkPostRefs and parsePoll).
 */
export async function createPost(
	user: Pick<User, 'id' | 'username' | 'name' | 'avatar'>,
	{
		content,
		images = [],
		image_sizes = null,
		gif = null,
		audio = null,
		song = null,
		reply_to,
		quote_of = null,
		poll = null
	}: {
		content: string;
		images?: string[];
		/** in the order of `images`, null when unknown */
		image_sizes?: ImageSize[] | null;
		gif?: Gif | null;
		audio?: VoiceNote | null;
		/** a song, already checked (see parseSong) */
		song?: Song | null;
		reply_to: number | null;
		quote_of?: number | null;
		poll?: PollInput | null;
	}
) {
	// the post, its hashtags, poll and notifications together, so a post never shows up without them
	const { created, notifications } = await db.transaction(async (tx) => {
		const [row] = await tx
			.insert(posts)
			.values({
				user_id: user.id,
				content,
				images,
				image_sizes: images.length ? image_sizes : null,
				gif,
				audio,
				song,
				reply_to,
				quote_of,
				is_quote: quote_of !== null
			})
			.returning({ id: posts.id });
		const tags = extractHashtags(content);
		if (tags.length)
			await tx.insert(post_hashtags).values(tags.map((tag) => ({ post_id: row.id, tag })));
		if (poll)
			await tx.insert(polls).values({
				post_id: row.id,
				options: poll.options,
				// the database clock, which also decides whether it is closed
				ends_at: sql`NOW() + make_interval(mins => ${poll.minutes})`
			});
		const notifications = await onPostCreated(tx, {
			id: row.id,
			user_id: user.id,
			content,
			reply_to,
			quote_of
		});
		// replying to or quoting a post reads what its account was told about that post
		const target = reply_to ?? quote_of;
		if (target !== null) notifications.push(...(await markActedOnPost(tx, user.id, target)));
		return { created: row, notifications };
	});

	// so the post shows up with its link preview, unless the site is slow
	await warmLinkPreview(content);
	// read back like everywhere else, with the quoted post and the counts
	const [post] = await getPosts({ postId: created.id, loggedUser: user });

	void publishPost(post.id, notifications);
	void announcePost(post);
	return post;
}

/** Deletes a post with its replies and their images. False when it doesn't exist. */
export async function deletePost(postId: number) {
	// replies go with the post: collect the images of the whole thread first
	const images = await imagesOfPostTrees(sql`id = ${postId}`);
	const deleted = await db
		.delete(posts)
		.where(eq(posts.id, postId))
		.returning({ id: posts.id, reply_to: posts.reply_to, quote_of: posts.quote_of });
	if (deleted.length === 0) return false;

	await removeUploads(images);
	publishDeleted(postId, deleted[0].reply_to, deleted[0].quote_of);
	return true;
}

/** Likes or unlikes a post. Idempotent, unlike the toggle of the like button. */
export async function setLiked(userId: number, postId: number, liked: boolean) {
	const [post] = await db
		.select({ id: posts.id, user_id: posts.user_id })
		.from(posts)
		.where(eq(posts.id, postId));
	if (!post) return null;
	const { total, changes } = await db.transaction(async (tx) => {
		let created: Notification[] = [];
		let removed: Notification[] = [];
		let read: Notification[] = [];
		// liking (or unliking) again changes nothing
		if (liked) {
			const added = await tx
				.insert(likes)
				.values({ user_id: userId, post_id: postId })
				.onConflictDoNothing({ target: [likes.user_id, likes.post_id] })
				.returning({ post_id: likes.post_id });
			if (added.length) {
				created = await onLike(tx, userId, postId);
				read = await markActedOnPost(tx, userId, postId);
			}
		} else {
			const gone = await tx
				.delete(likes)
				.where(and(eq(likes.user_id, userId), eq(likes.post_id, postId)))
				.returning({ post_id: likes.post_id });
			if (gone.length) removed = await onUnlike(tx, userId, postId);
		}
		return {
			total: await tx.$count(likes, eq(likes.post_id, postId)),
			changes: { created, removed, read }
		};
	});
	void publishLikes(postId, total, changes);
	return { liked, likes: total };
}

/** Regiorgs or un-regiorgs a post. Idempotent, unlike the toggle of the regiorg button. */
export async function setRegiorged(userId: number, postId: number, regiorged: boolean) {
	const [post] = await db
		.select({ id: posts.id, user_id: posts.user_id })
		.from(posts)
		.where(eq(posts.id, postId));
	if (!post) return null;
	const { added, total, changes } = await db.transaction(async (tx) => {
		let added = false;
		let created: Notification[] = [];
		let removed: Notification[] = [];
		let read: Notification[] = [];
		if (regiorged) {
			const res = await tx
				.insert(regiorgs)
				.values({ user_id: userId, post_id: postId })
				.onConflictDoNothing({ target: [regiorgs.user_id, regiorgs.post_id] })
				.returning({ post_id: regiorgs.post_id });
			added = res.length > 0;
			if (added) {
				created = await onRegiorg(tx, userId, postId);
				read = await markActedOnPost(tx, userId, postId);
			}
		} else {
			const gone = await tx
				.delete(regiorgs)
				.where(and(eq(regiorgs.user_id, userId), eq(regiorgs.post_id, postId)))
				.returning({ post_id: regiorgs.post_id });
			if (gone.length) removed = await onUnregiorg(tx, userId, postId);
		}
		return {
			added,
			total: await tx.$count(regiorgs, eq(regiorgs.post_id, postId)),
			changes: { created, removed, read }
		};
	});
	void publishRegiorg(postId, total, added ? userId : null, changes);
	return { regiorged, regiorgs: total };
}

/** The id of the post pinned to a profile, null when there is none. */
export async function getPinnedId(userId: number) {
	const [row] = await db
		.select({ id: users.pinned_post_id })
		.from(users)
		.where(eq(users.id, userId));
	return row?.id ?? null;
}

/**
 * Pins one of `userId`'s own posts to their profile (replacing the previous pin), or unpins it.
 * Null when the post isn't theirs to pin; replies can't be pinned.
 */
export async function setPinned(userId: number, postId: number, pinned: boolean) {
	const [post] = await db
		.select({ id: posts.id, user_id: posts.user_id, reply_to: posts.reply_to })
		.from(posts)
		.where(eq(posts.id, postId));
	if (!post || post.user_id !== userId || post.reply_to !== null) return null;
	if (pinned) await db.update(users).set({ pinned_post_id: postId }).where(eq(users.id, userId));
	else
		await db
			.update(users)
			.set({ pinned_post_id: null })
			.where(and(eq(users.id, userId), eq(users.pinned_post_id, postId)));
	return { pinned };
}

/** How many posts can be pinned to the home timeline at once. */
export const MAX_TIMELINE_PINS = 3;

/** The posts pinned to the home timeline, the most recently pinned first. */
export async function getTimelinePinned(loggedUser: Pick<User, 'id'> | null | undefined) {
	const ids = await db
		.select({ id: posts.id })
		.from(posts)
		.where(isNotNull(posts.timeline_pinned_at))
		.orderBy(desc(posts.timeline_pinned_at));
	if (ids.length === 0) return [];
	const found = await getPosts({
		loggedUser,
		where: inArray(
			posts.id,
			ids.map((r) => r.id)
		)
	});
	const byId = new Map(found.map((p) => [p.id, p]));
	return ids.flatMap((r) => byId.get(r.id) ?? []);
}

/**
 * Pins a top-level post to the home timeline for everyone, or unpins it. Callers must check the
 * viewer is staff. An error message and status when it can't be done.
 */
export async function setTimelinePinned(postId: number, pinned: boolean) {
	const [post] = await db
		.select({ reply_to: posts.reply_to, pinned_at: posts.timeline_pinned_at })
		.from(posts)
		.where(eq(posts.id, postId));
	if (!post) return { status: 404, message: 'Post not found' } as const;
	if (post.reply_to !== null) return { status: 400, message: "Replies can't be pinned" } as const;
	if (pinned && post.pinned_at === null) {
		const total = await db.$count(posts, isNotNull(posts.timeline_pinned_at));
		if (total >= MAX_TIMELINE_PINS)
			return {
				status: 409,
				message: `At most ${MAX_TIMELINE_PINS} posts can be pinned, unpin one first`
			} as const;
	}
	// re-pinning keeps the original pin time, so the order of the pins doesn't change
	if (pinned)
		await db
			.update(posts)
			.set({ timeline_pinned_at: sql`COALESCE(${posts.timeline_pinned_at}, NOW())` })
			.where(eq(posts.id, postId));
	else await db.update(posts).set({ timeline_pinned_at: null }).where(eq(posts.id, postId));
	return { pinned };
}

/** Whether `userId` has regiorged the post. */
export async function isRegiorged(userId: number, postId: number) {
	const n = await db.$count(
		regiorgs,
		and(eq(regiorgs.user_id, userId), eq(regiorgs.post_id, postId))
	);
	return n > 0;
}
