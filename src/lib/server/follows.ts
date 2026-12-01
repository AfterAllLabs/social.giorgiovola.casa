import { and, desc, eq, sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { db, follows, users } from './db/index.js';
import { markActedOnFollow, onFollow, onUnfollow, type NotificationChanges } from './notify.js';
import type { FollowedBy, FollowListEntry, ProfileCard } from '#lib/types.js';

/**
 * Follows or unfollows. Returns the notification a new follow created, or the one an unfollow
 * removed (none when nothing changed), for publishFollow.
 */
export async function setFollowing(
	followerId: number,
	followedId: number,
	following: boolean
): Promise<NotificationChanges> {
	return db.transaction(async (tx) => {
		if (following) {
			const inserted = await tx
				.insert(follows)
				.values({ follower_id: followerId, followed_id: followedId })
				.onConflictDoNothing()
				.returning({ id: follows.follower_id });
			const created = inserted.length ? await onFollow(tx, followerId, followedId) : [];
			const read = inserted.length ? await markActedOnFollow(tx, followerId, followedId) : [];
			return { created, removed: [], read };
		}
		const deleted = await tx
			.delete(follows)
			.where(and(eq(follows.follower_id, followerId), eq(follows.followed_id, followedId)))
			.returning({ id: follows.follower_id });
		const removed = deleted.length ? await onUnfollow(tx, followerId, followedId) : [];
		return { created: [], removed };
	});
}

/** Follower / following counts of a profile, and whether `viewerId` follows it. */
export async function getFollowStats(userId: number, viewerId?: number | null) {
	const [followers, following, followed] = await Promise.all([
		db.$count(follows, eq(follows.followed_id, userId)),
		db.$count(follows, eq(follows.follower_id, userId)),
		viewerId && viewerId !== userId
			? db.$count(follows, and(eq(follows.follower_id, viewerId), eq(follows.followed_id, userId)))
			: 0
	]);
	return { followers, following, followed: followed > 0 };
}

/** Usernames followed by a profile, so the following feed can filter realtime posts. */
export async function followedUsernames(userId: number) {
	const rows = await db
		.select({ username: users.username })
		.from(follows)
		.innerJoin(users, eq(follows.followed_id, users.id))
		.where(eq(follows.follower_id, userId));
	return rows.map((r) => r.username);
}

const MUTUALS_SHOWN = 3;

/** Profiles `viewerId` follows that follow `userId`: the most recent few, and how many in all. */
export async function getFollowedBy(userId: number, viewerId: number): Promise<FollowedBy> {
	if (userId === viewerId) return { users: [], total: 0 };
	const rows = await db
		.select({
			username: users.username,
			name: users.name,
			avatar: users.avatar,
			total: sql<number>`(COUNT(*) OVER ())::int`
		})
		.from(follows)
		.innerJoin(users, eq(users.id, follows.follower_id))
		.where(and(eq(follows.followed_id, userId), followedByViewer(follows.follower_id, viewerId)))
		.orderBy(desc(follows.created_at))
		.limit(MUTUALS_SHOWN);
	return {
		users: rows.map(({ username, name, avatar }) => ({ username, name, avatar })),
		total: rows[0]?.total ?? 0
	};
}

const followedByViewer = (column: AnyPgColumn, viewerId: number) =>
	sql`${column} IN (SELECT f.followed_id FROM follows f WHERE f.follower_id = ${viewerId})`;

export type FollowList = 'followers' | 'following' | 'known';
export const FOLLOW_PAGE_SIZE = 20;

/**
 * A page of a profile's followers, of the profiles it follows, or of its followers the viewer
 * follows ('known'), most recent first. Public: the viewer only adds the follow state of each row.
 */
export async function listFollows(
	userId: number,
	list: FollowList,
	viewerId: number | null | undefined,
	offset = 0,
	limit = FOLLOW_PAGE_SIZE
): Promise<FollowListEntry[]> {
	// the other side of the follow is the profile listed
	const listed = list === 'following' ? follows.followed_id : follows.follower_id;
	const owner = list === 'following' ? follows.follower_id : follows.followed_id;
	if (list === 'known' && !viewerId) return [];
	const viewer = viewerId ?? 0;
	return db
		.select({
			username: users.username,
			name: users.name,
			avatar: users.avatar,
			bio: users.bio,
			followed: sql<boolean>`EXISTS (
				SELECT 1 FROM follows f WHERE f.follower_id = ${viewer} AND f.followed_id = ${users.id}
			)`,
			followsYou: sql<boolean>`EXISTS (
				SELECT 1 FROM follows f WHERE f.follower_id = ${users.id} AND f.followed_id = ${viewer}
			)`,
			self: sql<boolean>`${users.id} = ${viewer}`
		})
		.from(follows)
		.innerJoin(users, eq(users.id, listed))
		.where(and(eq(owner, userId), list === 'known' ? followedByViewer(listed, viewer) : undefined))
		.orderBy(desc(follows.created_at), desc(listed))
		.limit(limit)
		.offset(offset);
}

/**
 * A page of a profile's followers, followings or "followers you know" (`limit + 1` rows). Null
 * when the profile doesn't exist.
 */
export async function followList(
	username: string,
	list: FollowList,
	viewerId: number | null | undefined,
	limit: number,
	offset: number
) {
	const [profile] = await db
		.select({ id: users.id })
		.from(users)
		.where(eq(users.username, username.toLowerCase()));
	if (!profile) return null;
	return listFollows(profile.id, list, viewerId, offset, limit + 1);
}

/** What the profile hover card shows. Null when the username doesn't exist. */
export async function getProfileCard(
	username: string,
	viewerId?: number | null
): Promise<ProfileCard | null> {
	const [profile] = await db
		.select({
			id: users.id,
			username: users.username,
			name: users.name,
			avatar: users.avatar,
			bio: users.bio,
			website: users.website,
			bot: users.bot,
			profile_song: users.profile_song
		})
		.from(users)
		.where(eq(users.username, username.toLowerCase()));
	if (!profile) return null;

	const self = viewerId === profile.id;
	const others = viewerId && !self;
	const [stats, followsYou, followedBy] = await Promise.all([
		getFollowStats(profile.id, viewerId),
		others
			? db.$count(
					follows,
					and(eq(follows.follower_id, profile.id), eq(follows.followed_id, viewerId))
			  )
			: 0,
		others ? getFollowedBy(profile.id, viewerId) : { users: [], total: 0 }
	]);

	return {
		username: profile.username,
		name: profile.name,
		avatar: profile.avatar,
		bot: profile.bot,
		bio: profile.bio,
		website: profile.website,
		profile_song: profile.profile_song,
		...stats,
		self,
		followsYou: followsYou > 0,
		followedBy
	};
}
