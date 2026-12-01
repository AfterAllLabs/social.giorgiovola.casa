import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import { db, blocks, dm_mutes, messages, users } from './db/index.js';
import type {
	ChatMessage,
	ChatPeer,
	Conversation,
	Gif,
	ImageSize,
	Song,
	VoiceNote
} from '#lib/types.js';
import type { StoredImage } from './images.js';
import { messagePreview } from '#lib/mediaPreview.js';
import { filesOf } from './images.js';
import { linkedPosts } from './linkedPosts.js';
import { linkedSongs } from './linkedSongs.js';
import { unreadGroupCount } from './groups.js';
import { markDirectReactionsRead, withRepliesAndReactions } from './messageReactions.js';
import { EDIT_INTERVAL, editable } from '#lib/messageEdits.js';
import { messageFallback, songFallback, stripFallback } from './voiceFallback.js';

const THREAD_PAGE = 30;
const PREVIEW_LENGTH = 200;

type Party = { id: number; username: string };

const between = (a: number, b: number) =>
	or(
		and(eq(messages.sender_id, a), eq(messages.recipient_id, b)),
		and(eq(messages.sender_id, b), eq(messages.recipient_id, a))
	);

/** Unread direct and group messages, muted conversations aside: the badge of the messages icon. */
export async function unreadMessageCount(userId: number) {
	const [direct, groups] = await Promise.all([
		db.$count(
			messages,
			and(
				eq(messages.recipient_id, userId),
				isNull(messages.read_at),
				sql`NOT EXISTS (SELECT 1 FROM ${dm_mutes} WHERE ${dm_mutes.user_id} = ${userId} AND ${dm_mutes.peer_id} = ${messages.sender_id})`
			)
		),
		unreadGroupCount(userId)
	]);
	return direct + groups;
}

export async function isDmMuted(meId: number, peerId: number) {
	return (
		(await db.$count(dm_mutes, and(eq(dm_mutes.user_id, meId), eq(dm_mutes.peer_id, peerId)))) > 0
	);
}

export async function setDmMuted(meId: number, peerId: number, muted: boolean) {
	if (muted) {
		await db.insert(dm_mutes).values({ user_id: meId, peer_id: peerId }).onConflictDoNothing();
	} else {
		await db.delete(dm_mutes).where(and(eq(dm_mutes.user_id, meId), eq(dm_mutes.peer_id, peerId)));
	}
}

/** Usernames of the people whose conversation this profile muted. */
export async function mutedPeers(userId: number) {
	const rows = await db
		.select({ username: users.username })
		.from(dm_mutes)
		.innerJoin(users, eq(users.id, dm_mutes.peer_id))
		.where(eq(dm_mutes.user_id, userId));
	return rows.map((r) => r.username);
}

/** Who blocked whom between two profiles: `me` if I did, `peer` if they did. */
export async function getBlock(
	meId: number,
	peerId: number
): Promise<{ me: boolean; peer: boolean }> {
	const rows = await db
		.select({ blocker_id: blocks.blocker_id })
		.from(blocks)
		.where(
			or(
				and(eq(blocks.blocker_id, meId), eq(blocks.blocked_id, peerId)),
				and(eq(blocks.blocker_id, peerId), eq(blocks.blocked_id, meId))
			)
		);
	return {
		me: rows.some((r) => r.blocker_id === meId),
		peer: rows.some((r) => r.blocker_id === peerId)
	};
}

export async function setBlocked(meId: number, peerId: number, blocked: boolean) {
	if (blocked) {
		await db.insert(blocks).values({ blocker_id: meId, blocked_id: peerId }).onConflictDoNothing();
	} else {
		await db.delete(blocks).where(and(eq(blocks.blocker_id, meId), eq(blocks.blocked_id, peerId)));
	}
}

export async function findPeer(username: string): Promise<(ChatPeer & Party) | null> {
	const [peer] = await db
		.select({ id: users.id, username: users.username, name: users.name, avatar: users.avatar })
		.from(users)
		.where(eq(users.username, username.toLowerCase()));
	return peer ?? null;
}

type Row = {
	id: number;
	content: string;
	images: string[];
	image_sizes: ImageSize[] | null;
	gif: Gif | null;
	audio: VoiceNote | null;
	song: Song | null;
	audio_played_at: Date | null;
	reply_to_id: number | null;
	created_at: Date;
	edited_at: Date | null;
};

const toChatMessage = (row: Row, sender: string, recipient: string) => ({
	id: row.id,
	sender,
	recipient,
	content: row.content,
	images: row.images,
	image_sizes: row.image_sizes,
	gif: row.gif,
	audio: row.audio,
	song: row.song,
	audio_played_at: row.audio_played_at,
	reply_to_id: row.reply_to_id,
	created_at: row.created_at,
	edited_at: row.edited_at
});

/**
 * Fills `linked_post` (the post each message links to, if any), `link_song` (the Deezer track it
 * links to, when it has no song of its own), `reply_to` and `reactions`.
 */
async function complete(found: ReturnType<typeof toChatMessage>[]): Promise<ChatMessage[]> {
	const [linked, songs, withExtras] = await Promise.all([
		linkedPosts(found.map((m) => m.content)),
		linkedSongs(found.map((m) => (m.song ? '' : m.content))),
		withRepliesAndReactions('direct', found)
	]);
	return withExtras.map((m, i) => ({ ...m, linked_post: linked[i], link_song: songs[i] }));
}

/** A page of a conversation, oldest first: the latest messages, or the ones before `before`. */
export async function getThread(me: Party, peer: Party, before?: number | null) {
	const rows = await db
		.select({
			id: messages.id,
			sender_id: messages.sender_id,
			content: messages.content,
			images: messages.images,
			image_sizes: messages.image_sizes,
			gif: messages.gif,
			audio: messages.audio,
			song: messages.song,
			audio_played_at: messages.audio_played_at,
			reply_to_id: messages.reply_to_id,
			created_at: messages.created_at,
			edited_at: messages.edited_at
		})
		.from(messages)
		.where(and(between(me.id, peer.id), before != null ? lt(messages.id, before) : undefined))
		.orderBy(desc(messages.id))
		.limit(THREAD_PAGE + 1);

	return {
		hasMore: rows.length > THREAD_PAGE,
		messages: await complete(
			rows
				.slice(0, THREAD_PAGE)
				.reverse()
				.map((row) =>
					row.sender_id === me.id
						? toChatMessage(row, me.username, peer.username)
						: toChatMessage(row, peer.username, me.username)
				)
		)
	};
}

type ListOptions = { afterId: number | null; limit: number };

/**
 * A conversation for the bot API, oldest first: the messages after `afterId`, or the latest
 * ones when it isn't given.
 */
export async function getThreadFrom(me: Party, peer: Party, { afterId, limit }: ListOptions) {
	const rows = await db
		.select({
			id: messages.id,
			sender_id: messages.sender_id,
			content: messages.content,
			images: messages.images,
			image_sizes: messages.image_sizes,
			gif: messages.gif,
			audio: messages.audio,
			song: messages.song,
			audio_played_at: messages.audio_played_at,
			reply_to_id: messages.reply_to_id,
			created_at: messages.created_at,
			edited_at: messages.edited_at
		})
		.from(messages)
		.where(and(between(me.id, peer.id), afterId !== null ? gt(messages.id, afterId) : undefined))
		.orderBy(afterId === null ? desc(messages.id) : asc(messages.id))
		.limit(limit);
	if (afterId === null) rows.reverse();
	return complete(
		rows.map((row) =>
			row.sender_id === me.id
				? toChatMessage(row, me.username, peer.username)
				: toChatMessage(row, peer.username, me.username)
		)
	);
}

/** Messages received by a profile from anyone, oldest first, like `getThreadFrom`. */
export async function getReceived(me: Party, { afterId, limit }: ListOptions) {
	const rows = await db
		.select({
			id: messages.id,
			sender: users.username,
			content: messages.content,
			images: messages.images,
			image_sizes: messages.image_sizes,
			gif: messages.gif,
			audio: messages.audio,
			song: messages.song,
			audio_played_at: messages.audio_played_at,
			reply_to_id: messages.reply_to_id,
			created_at: messages.created_at,
			edited_at: messages.edited_at
		})
		.from(messages)
		.innerJoin(users, eq(users.id, messages.sender_id))
		.where(
			and(eq(messages.recipient_id, me.id), afterId !== null ? gt(messages.id, afterId) : undefined)
		)
		.orderBy(afterId === null ? desc(messages.id) : asc(messages.id))
		.limit(limit);
	if (afterId === null) rows.reverse();
	return complete(rows.map((row) => toChatMessage(row, row.sender, me.username)));
}

/** Sends a message; `replyTo` must be a message of this conversation (see isDirectMessageBetween). */
export async function sendMessage(
	me: Party,
	peer: Party,
	content: string,
	stored: StoredImage[] = [],
	replyTo: number | null = null,
	gif: Gif | null = null,
	audio: VoiceNote | null = null,
	song: Song | null = null
): Promise<ChatMessage> {
	const images = stored.map((i) => i.url);
	const image_sizes = stored.length ? stored.map((i) => i.size) : null;
	const [row] = await db
		.insert(messages)
		.values({
			sender_id: me.id,
			recipient_id: peer.id,
			content,
			images,
			image_sizes,
			gif,
			audio,
			song,
			reply_to_id: replyTo
		})
		.returning({ id: messages.id, created_at: messages.created_at });
	const [message] = await complete([
		toChatMessage(
			{
				...row,
				content,
				images,
				image_sizes,
				gif,
				audio,
				song,
				audio_played_at: null,
				reply_to_id: replyTo,
				edited_at: null
			},
			me.username,
			peer.username
		)
	]);
	return message;
}

const editedColumns = {
	id: messages.id,
	content: messages.content,
	images: messages.images,
	image_sizes: messages.image_sizes,
	gif: messages.gif,
	audio: messages.audio,
	song: messages.song,
	audio_played_at: messages.audio_played_at,
	reply_to_id: messages.reply_to_id,
	created_at: messages.created_at,
	edited_at: messages.edited_at
};

/**
 * Changes the text of a message `me` sent to `peer`, within the edit window. Returns the message,
 * `gone` when there is no such message of theirs, `expired` past the window, or `empty` when it
 * would leave a message with neither text nor images.
 */
export async function editMessage(
	me: Party,
	peer: Party,
	id: number,
	content: string
): Promise<ChatMessage | 'gone' | 'expired' | 'empty'> {
	const mineTo = and(
		eq(messages.id, id),
		eq(messages.sender_id, me.id),
		eq(messages.recipient_id, peer.id)
	);
	const [found] = await db
		.select({
			content: messages.content,
			images: messages.images,
			gif: messages.gif,
			audio: messages.audio,
			song: messages.song,
			audio_played_at: messages.audio_played_at,
			created_at: messages.created_at
		})
		.from(messages)
		.where(mineTo);
	if (!found) return 'gone';
	if (!editable(found.created_at)) return 'expired';
	// what an old client showed for the voice note comes back with the caption it edited
	if (found.audio) content = stripFallback(content, messageFallback(found.audio.duration_ms));
	if (found.song) content = stripFallback(content, songFallback(found.song));
	if (!content && found.images.length === 0 && !found.gif && !found.audio && !found.song)
		return 'empty';
	// the same text: nothing to mark as edited
	const [row] =
		content === found.content
			? await db.select(editedColumns).from(messages).where(mineTo)
			: await db
					.update(messages)
					.set({ content, edited_at: sql`NOW()` })
					// the window is checked again, in case it closed in between
					.where(and(mineTo, gt(messages.created_at, sql`NOW() - ${EDIT_INTERVAL}::interval`)))
					.returning(editedColumns);
	if (!row) return 'expired';
	const [message] = await complete([toChatMessage(row, me.username, peer.username)]);
	return message;
}

/**
 * Deletes a message, only if `senderId` sent it. Returns the recipient and the files (images,
 * voice note) to remove from storage, or null when there was nothing of theirs to delete.
 */
export async function deleteMessage(senderId: number, id: number, recipientId?: number) {
	const [row] = await db
		.delete(messages)
		.where(
			and(
				eq(messages.id, id),
				eq(messages.sender_id, senderId),
				recipientId === undefined ? undefined : eq(messages.recipient_id, recipientId)
			)
		)
		.returning({ recipient_id: messages.recipient_id, files: filesOf('messages') });
	return row ?? null;
}

/**
 * Marks the voice note of message `id`, sent by `peer` to `me`, as played. Idempotent: the first
 * time is kept. Null when there is no such message with a voice note; `mine` when `me` sent it.
 */
export async function markAudioPlayed(
	me: Party,
	peer: Party,
	id: number
): Promise<{ audio_played_at: Date; changed: boolean } | 'mine' | null> {
	const [updated] = await db
		.update(messages)
		.set({ audio_played_at: sql`NOW()` })
		.where(
			and(
				eq(messages.id, id),
				eq(messages.sender_id, peer.id),
				eq(messages.recipient_id, me.id),
				isNotNull(messages.audio),
				isNull(messages.audio_played_at)
			)
		)
		.returning({ audio_played_at: messages.audio_played_at });
	if (updated?.audio_played_at) return { audio_played_at: updated.audio_played_at, changed: true };
	const [found] = await db
		.select({
			sender_id: messages.sender_id,
			audio: sql<boolean>`(${messages.audio} IS NOT NULL)`,
			audio_played_at: messages.audio_played_at
		})
		.from(messages)
		.where(and(eq(messages.id, id), between(me.id, peer.id)));
	if (!found || !found.audio) return null;
	if (found.sender_id === me.id) return 'mine';
	return found.audio_played_at ? { audio_played_at: found.audio_played_at, changed: false } : null;
}

/** The oldest message `peerId` sent to `userId` that is still unread, null when there is none. */
export async function firstUnreadMessage(userId: number, peerId: number) {
	const [row] = await db
		.select({ id: sql<number | null>`MIN(${messages.id})` })
		.from(messages)
		.where(
			and(
				eq(messages.recipient_id, userId),
				eq(messages.sender_id, peerId),
				isNull(messages.read_at)
			)
		);
	return row?.id ?? null;
}

/**
 * Marks what `peerId` sent to `userId` as read, and the reactions of `peerId` to what `userId`
 * sent; returns whether anything changed.
 */
export async function markThreadRead(userId: number, peerId: number) {
	const [updated, reactions] = await Promise.all([
		markMessagesRead(userId, peerId),
		markDirectReactionsRead(userId, peerId)
	]);
	return updated || reactions;
}

async function markMessagesRead(userId: number, peerId: number) {
	const updated = await db
		.update(messages)
		.set({ read_at: sql`NOW()` })
		.where(
			and(
				eq(messages.recipient_id, userId),
				eq(messages.sender_id, peerId),
				isNull(messages.read_at)
			)
		)
		.returning({ id: messages.id });
	return updated.length > 0;
}

/** The user's conversations, most recent first. */
export async function getConversations(userId: number): Promise<Conversation[]> {
	// the pair of participants, in the same order whoever sent the message
	const low = sql`LEAST(${messages.sender_id}, ${messages.recipient_id})`;
	const high = sql`GREATEST(${messages.sender_id}, ${messages.recipient_id})`;
	const latest = await db
		.selectDistinctOn([low, high], {
			id: messages.id,
			sender_id: messages.sender_id,
			recipient_id: messages.recipient_id,
			content: sql<string>`LEFT(${messages.content}, ${PREVIEW_LENGTH})`,
			images: sql<number>`CARDINALITY(${messages.images})`,
			gif: sql<boolean>`(${messages.gif} IS NOT NULL)`,
			audio_ms: sql<number | null>`(${messages.audio}->>'duration_ms')::int`,
			song_title: sql<string | null>`(${messages.song}->>'title')`,
			created_at: messages.created_at
		})
		.from(messages)
		.where(or(eq(messages.sender_id, userId), eq(messages.recipient_id, userId)))
		.orderBy(low, high, desc(messages.id));
	if (latest.length === 0) return [];

	const peerOf = (row: (typeof latest)[number]) =>
		row.sender_id === userId ? row.recipient_id : row.sender_id;

	const [peers, unread] = await Promise.all([
		db
			.select({ id: users.id, username: users.username, name: users.name, avatar: users.avatar })
			.from(users)
			.where(inArray(users.id, latest.map(peerOf))),
		db
			.select({ sender_id: messages.sender_id, count: sql<number>`COUNT(*)::int` })
			.from(messages)
			.where(and(eq(messages.recipient_id, userId), isNull(messages.read_at)))
			.groupBy(messages.sender_id)
	]);

	return latest
		.sort((a, b) => b.id - a.id)
		.flatMap((row) => {
			const peer = peers.find((p) => p.id === peerOf(row));
			if (!peer) return [];
			const { username, name, avatar } = peer;
			return [
				{
					peer: { username, name, avatar },
					preview: messagePreview(row),
					mine: row.sender_id === userId,
					created_at: row.created_at,
					unread: unread.find((u) => u.sender_id === peer.id)?.count ?? 0
				}
			];
		});
}
