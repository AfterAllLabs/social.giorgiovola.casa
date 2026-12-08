import { eq, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Post, User } from '#lib/types.js';
import { extractHashtags } from '#lib/hashtags.js';
import { db, polls, post_hashtags, posts, users } from './db/index.js';
import { ApiError, fail, readJson } from './api.js';
import { checkPostRefs, createPost, deletePost, getPosts } from './posts.js';
import { LIMITS, normalizePostContent, parseId, parsePoll } from './validation.js';
import {
	ImageError,
	POST_IMAGE_SIZE,
	removeUploads,
	saveUpload,
	sniffImage,
	toWebp
} from './images.js';
import { actionsLimited, assertStillAllowed, canDeletePostOf, logAction } from './moderation.js';
import { resolveReportsOfPost } from './reports.js';
import { checkStaged, claimStaged, parseStagedIds } from './stagedUploads.js';
import { broadcast, publishNotifications, publishToProfile } from './realtime.js';
import { audioPending, parseAudioId, sendWithAudio } from './stagedAudio.js';
import { onPostEdited } from './notify.js';
import { warmLinkPreview } from './linkPreviews.js';
import { parseGif } from './gifs.js';
import { parseSong } from './music.js';
import { postFallback, songFallback, stripFallback } from './voiceFallback.js';

/** Writing posts: the input of a new post, editing and deleting. */

type RawPost = { body: Record<string, unknown>; files: File[] };

/**
 * The body of a new post: JSON (`uploads` are ids from POST /api/v1/uploads), or multipart with
 * `images` files for browsers. A poll is `{ options, duration_minutes }` (`minutes` too).
 */
export async function readPostBody(request: Request, locals: App.Locals): Promise<RawPost> {
	if (request.headers.get('content-type')?.startsWith('multipart/form-data')) {
		// multipart is for image files, and bots can't attach images (like in the bot API)
		if (locals.auth === 'bot') fail(403, "Bots can't attach images, send JSON");
		let form: FormData;
		try {
			form = await request.formData();
		} catch {
			fail(400, 'Upload too big or invalid');
		}
		return {
			body: {
				content: form.get('content'),
				uploads: form.getAll('uploads'),
				reply_to: form.get('reply_to') || null,
				quote_of: form.get('quote_of') || null,
				gif: form.get('gif'),
				audio: form.get('audio'),
				song: form.get('song'),
				poll: form.has('poll_options')
					? { options: form.getAll('poll_options'), minutes: form.get('poll_minutes') }
					: null
			},
			files: form.getAll('images').filter((f): f is File => f instanceof File && f.size > 0)
		};
	}
	return { body: await readJson(request), files: [] };
}

const unwrap = <T>(value: T | Response): T => {
	if (value instanceof Response) throw value;
	return value;
};

/**
 * Validates and writes a new post, reply or quote by `user`, with its images, poll or voice note.
 * Answers the post, or a 202 response when its voice note is still being processed: the post is
 * then published when it's ready (see sendWithAudio).
 */
export async function submitPost(
	user: Pick<User, 'id' | 'username' | 'name' | 'avatar'>,
	{ body, files }: RawPost
): Promise<Post | Response> {
	const staged = unwrap(parseStagedIds(body.uploads));
	if (body.content != null && typeof body.content !== 'string')
		fail(400, 'content must be a string');
	const content = typeof body.content === 'string' ? normalizePostContent(body.content) : '';
	const gif = parseGif(body.gif) ?? null;
	const audioId = parseAudioId(body.audio);
	const hasSong = body.song !== undefined && body.song !== null && body.song !== '';
	if (!content && !gif && !audioId && !hasSong && files.length === 0 && staged.length === 0)
		fail(400, 'Missing content');
	if (gif && files.length + staged.length > 0)
		fail(400, 'A post can have a GIF or images, not both');
	if (audioId && (gif || files.length + staged.length > 0 || body.poll != null))
		fail(400, "A voice note can't have images, a GIF or a poll: only a caption");
	if (hasSong && (gif || audioId || files.length + staged.length > 0 || body.poll != null))
		fail(400, "A song can't have images, a GIF, a poll or a voice note: only text");
	if (content.length > LIMITS.postContent)
		fail(400, `Posts can be at most ${LIMITS.postContent} characters`);

	const pollBody = body.poll;
	if (pollBody != null && (typeof pollBody !== 'object' || Array.isArray(pollBody)))
		fail(400, 'poll must be an object: { "options": [...], "duration_minutes": n }');
	const p = (pollBody ?? null) as Record<string, unknown> | null;
	const poll = parsePoll(p?.options, p?.duration_minutes ?? p?.minutes);
	if ('error' in poll) fail(400, poll.error);
	if (poll.poll && !content) fail(400, 'A poll needs a question');
	if (files.length + staged.length > LIMITS.postImages)
		fail(400, `Posts can have at most ${LIMITS.postImages} images`);

	// validate everything before anything is written to disk
	const uploads: { buffer: Buffer; ext: string }[] = [];
	for (const file of files) {
		if (file.size > LIMITS.imageBytes) fail(400, 'Image too big, max size is 10mb');
		const buffer = Buffer.from(await file.arrayBuffer());
		const ext = sniffImage(buffer);
		if (!ext) fail(400, 'Unsupported image type, use PNG, JPEG, GIF, WebP, AVIF, BMP, ICO or SVG');
		uploads.push({ buffer, ext });
	}

	// from Deezer, so after everything that can be refused without asking it
	const song = (await parseSong(body.song, user.id)) ?? null;

	const reply_to = body.reply_to != null ? parseId(body.reply_to) : null;
	if (body.reply_to != null && reply_to === null) fail(400, 'Invalid reply_to');
	const quote_of = body.quote_of != null ? parseId(body.quote_of) : null;
	if (body.quote_of != null && quote_of === null) fail(400, 'Invalid quote_of');
	const refError = await checkPostRefs(reply_to, quote_of);
	if (refError) fail(refError.status, refError.message);
	const stagedMissing = checkStaged(user.id, staged);
	if (stagedMissing) throw stagedMissing;

	if (audioId) {
		const result = await sendWithAudio(
			user.id,
			audioId,
			'uploads',
			async (audio, deferred) => {
				// posted later: the author may have been muted or banned meanwhile
				if (deferred) await assertStillAllowed(user.id);
				return createPost(user, { content, reply_to, quote_of, audio });
			},
			(post) => ({ type: 'post', id: post.id }),
			(event, data) => publishToProfile(user.id, event, data)
		);
		return 'sent' in result ? result.sent : audioPending(result.pending);
	}

	let optimized: Buffer[];
	try {
		optimized = await Promise.all(
			uploads.map((u) => toWebp(u.buffer, u.ext, { size: POST_IMAGE_SIZE }))
		);
	} catch (e) {
		if (e instanceof ImageError) fail(400, e.message);
		throw e;
	}
	const saved = await Promise.all(optimized.map(saveUpload));
	const claimed = await claimStaged(user.id, staged);
	if (claimed instanceof Response) {
		await removeUploads(saved.map((s) => s.url));
		throw claimed;
	}
	const stored = [...saved, ...claimed];
	const images = stored.map((s) => s.url);
	const image_sizes = stored.map((s) => s.size);

	try {
		return await createPost(user, {
			content,
			images,
			image_sizes,
			gif,
			song,
			reply_to,
			quote_of,
			poll: poll.poll
		});
	} catch (e) {
		await removeUploads(images);
		throw e;
	}
}

/**
 * Edits the text of one of `user`'s own posts (images and polls stay as they are). Its hashtags
 * follow the new text, and profiles it newly @mentions are notified. Realtime clients get a
 * `post_edited` event.
 */
export async function editPost(user: Pick<User, 'id'>, postId: number, rawContent: string) {
	const [post] = await db
		.select({
			user_id: posts.user_id,
			images: posts.images,
			gif: posts.gif,
			audio: posts.audio,
			song: posts.song,
			poll: polls.post_id,
			username: users.username
		})
		.from(posts)
		.innerJoin(users, eq(users.id, posts.user_id))
		.leftJoin(polls, eq(polls.post_id, posts.id))
		.where(eq(posts.id, postId));
	if (!post) fail(404, 'Post not found');
	if (post.user_id !== user.id) fail(403, 'You can only edit your own posts');
	const normalized = normalizePostContent(rawContent);
	// what an old client showed for the voice note comes back with the caption it edited
	const unvoiced = post.audio
		? stripFallback(normalized, postFallback(post.audio.duration_ms, post.username, postId))
		: normalized;
	// and the line an old client showed for the song
	const content = post.song ? stripFallback(unvoiced, songFallback(post.song)) : unvoiced;
	// the same rules as a new post: the text of a poll is its question
	if (!content && post.poll !== null) fail(400, 'A poll needs a question');
	if (!content && post.images.length === 0 && !post.gif && !post.audio && !post.song)
		fail(400, 'Missing content');
	if (content.length > LIMITS.postContent)
		fail(400, `Posts can be at most ${LIMITS.postContent} characters`);

	const notifications = await db.transaction(async (tx) => {
		// the text it replaces, locked so two edits at once compare against each other's text
		const [previous] = await tx
			.select({ content: posts.content, reply_to: posts.reply_to, quote_of: posts.quote_of })
			.from(posts)
			.where(eq(posts.id, postId))
			.for('update');
		if (!previous) fail(404, 'Post not found');
		await tx
			.update(posts)
			.set({ content, edited_at: sql`NOW()` })
			.where(eq(posts.id, postId));
		await tx.delete(post_hashtags).where(eq(post_hashtags.post_id, postId));
		const tags = extractHashtags(content);
		if (tags.length)
			await tx.insert(post_hashtags).values(tags.map((tag) => ({ post_id: postId, tag })));
		return onPostEdited(
			tx,
			{
				id: postId,
				user_id: user.id,
				content,
				reply_to: previous.reply_to,
				quote_of: previous.quote_of
			},
			previous.content
		);
	});
	await warmLinkPreview(content);
	const [updated] = await getPosts({ postId, loggedUser: user });
	const [anonymous] = await getPosts({ postId });
	if (anonymous) broadcast('post_edited', anonymous);
	void publishNotifications({ created: notifications, removed: [] }).catch((e) =>
		console.error('realtime: publishNotifications failed', e)
	);
	return updated;
}

/**
 * Deletes a post with its replies: its author can, and staff can delete the posts of accounts
 * they outrank.
 */
export async function deletePostAs(locals: App.Locals, postId: number) {
	const user = locals.user;
	if (!user) fail(401, 'Sign in first');
	// the author's account decides whether a moderator may delete it
	const account = alias(users, 'account');
	const [target] = await db
		.select({
			user_id: posts.user_id,
			content: posts.content,
			images: posts.images,
			reply_to: posts.reply_to,
			author: users.username,
			account_id: account.id,
			account_username: account.username,
			role: account.role
		})
		.from(posts)
		.innerJoin(users, eq(posts.user_id, users.id))
		.innerJoin(account, eq(account.id, sql`COALESCE(${users.owner_id}, ${users.id})`))
		.where(eq(posts.id, postId));
	if (!target) fail(404, 'Post not found');
	const asStaff = target.user_id !== user.id;
	if (asStaff) {
		if (locals.auth === 'bot' || !canDeletePostOf(locals, target.role))
			fail(403, 'You can only delete your own posts');
		if (actionsLimited(locals.accountId ?? user.id)) throw new ApiError(429, 'Slow down');
	}
	// staff deleting a reported post settles its reports (they keep a copy of the text)
	const settled =
		asStaff && locals.accountId !== null
			? await resolveReportsOfPost(postId, locals.accountId)
			: [];
	if (!(await deletePost(postId))) fail(404, 'Post not found');
	if (asStaff && locals.accountId !== null) {
		const [actor] = await db
			.select({ id: users.id, username: users.username })
			.from(users)
			.where(eq(users.id, locals.accountId));
		await logAction({
			actor: actor ?? null,
			target: { id: target.account_id, username: target.account_username },
			action: 'delete_post',
			details: {
				post_id: postId,
				author: target.author,
				content: target.content.slice(0, 2000),
				images: target.images.length,
				reply: target.reply_to !== null,
				reports: settled.map((r) => r.id)
			}
		});
	}
}
