import { version } from '$app/env';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { accountProfileIds } from './accountProfiles.js';
import { db, follows, inbox, posts, users } from './db/index.js';
import { unreadMessageCount } from './messages';
import { unreadReactionCount } from './messageReactions.js';
import { getPosts } from './posts';
import { sendGroupMessagePush, sendMessagePush } from './push';
import type { ChatMessage, GroupMessage, MessageReaction, Post } from '#lib/types.js';
import type { Notification, NotificationChanges } from './notify.js';
import { withVoiceFallback, type Fallbacks } from './voiceFallback.js';

/**
 * In-process hub for server-sent events. One instance per server process, so this assumes a
 * single node/bun process (as in docker-compose). Running several would need the hub backed by
 * something shared like Postgres LISTEN/NOTIFY.
 */

type Client = {
	userId: number | null;
	/** the account the stream was opened by (null for bots and anonymous streams) */
	accountId: number | null;
	/** the session or token (sessions.token) the stream was opened with */
	sessionKey: string | null;
	/** the bot whose token opened the stream, so revoking the token ends it (closeBotStreams) */
	botId: number | null;
	/** the text fallbacks it needs: the features it didn't declare (voiceFallback.ts) */
	fallbacks: Fallbacks;
	send: (chunk: string) => void;
	close: () => void;
};

const clients = new Set<Client>();
const encoder = new TextEncoder();
const HEARTBEAT_MS = 8000;

const frame = (event: string, data: unknown) =>
	`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

/**
 * An event in the variants clients may need: as it is for clients that know voice notes and
 * songs, with the text fallbacks (voiceFallback.ts) for the others. Each is serialized once, when
 * a client first needs it, and a fallback only differs when the data holds a voice note or song.
 */
type Chunk = (fallbacks: Fallbacks) => string;

function chunk(event: string, data: unknown): Chunk {
	let modern: string | undefined;
	const variants = new Map<string, string>();
	return (fallbacks) => {
		modern ??= frame(event, data);
		if (!fallbacks.voice && !fallbacks.songs) return modern;
		const key = `${fallbacks.voice}${fallbacks.songs}`;
		let variant = variants.get(key);
		if (variant === undefined) {
			const changed = withVoiceFallback(data, fallbacks);
			variant = changed === data ? modern : frame(event, changed);
			variants.set(key, variant);
		}
		return variant;
	};
}

/** Sends an event to a client in the variant it understands. */
const deliver = (client: { fallbacks: Fallbacks; send: (chunk: string) => void }, c: Chunk) =>
	client.send(c(client.fallbacks));

/**
 * An event stream body: `register` adds the client to a hub and returns how to remove it.
 * `heartbeat` is sent every HEARTBEAT_MS: it keeps proxies and the runtime's idle timeout from
 * closing a quiet stream.
 */
function eventStream(
	signal: AbortSignal,
	heartbeat: string,
	register: (send: (chunk: string) => void, close: () => void) => () => void
) {
	let cleanup = () => {};
	return new ReadableStream<Uint8Array>({
		start(controller) {
			const send = (chunk: string) => {
				try {
					controller.enqueue(encoder.encode(chunk));
				} catch {
					cleanup();
				}
			};
			const timer = setInterval(() => send(heartbeat), HEARTBEAT_MS);
			let closed = false;
			send('retry: 3000\n\n');
			const unregister = register(send, () => cleanup());
			cleanup = () => {
				if (closed) return;
				closed = true;
				clearInterval(timer);
				unregister();
				try {
					controller.close();
				} catch {
					// already closed
				}
			};
			signal.addEventListener('abort', cleanup);
			// the request may have gone away while the stream was being set up
			if (signal.aborted) cleanup();
		},
		cancel() {
			cleanup();
		}
	});
}

// each open stream holds a connection and a timer: one owner (an account, a bot, an IP address)
// can only open so many at once. Generous, since every tab of the web UI keeps one open
const MAX_STREAMS = { account: 30, bot: 10, ip: 30 } as const;
// anonymous streams when the client address isn't known (no ADDRESS_HEADER), all together
const MAX_ANONYMOUS_STREAMS = 2000;
const openCounts = new Map<string, number>();

/** Who a stream counts against, and how many that owner may have open. */
export type StreamOwner = { key: string; max: number };

export function streamOwner(
	locals: Pick<App.Locals, 'auth' | 'user' | 'accountId'>,
	ip: string | null
): StreamOwner {
	if (locals.auth === 'bot' && locals.user)
		return { key: `bot:${locals.user.id}`, max: MAX_STREAMS.bot };
	if (locals.accountId !== null)
		return { key: `account:${locals.accountId}`, max: MAX_STREAMS.account };
	if (ip) return { key: `ip:${ip}`, max: MAX_STREAMS.ip };
	return { key: 'anonymous', max: MAX_ANONYMOUS_STREAMS };
}

/** Takes one of the owner's stream slots; null when they are all in use. */
function reserve(owner: StreamOwner): (() => void) | null {
	const count = openCounts.get(owner.key) ?? 0;
	if (count >= owner.max) return null;
	openCounts.set(owner.key, count + 1);
	let released = false;
	return () => {
		if (released) return;
		released = true;
		const left = (openCounts.get(owner.key) ?? 1) - 1;
		if (left > 0) openCounts.set(owner.key, left);
		else openCounts.delete(owner.key);
	};
}

/** The 429 for an owner with every stream slot in use. */
export const tooManyStreams = () =>
	Response.json(
		{ error: 'Too many open streams, close some first' },
		{ status: 429, headers: { 'Retry-After': '60' } }
	);

/** Registers a client; returns the stream body, or null when `owner` has too many open. */
export function openStream(
	userId: number | null,
	sessionKey: string | null,
	botId: number | null,
	owner: StreamOwner,
	signal: AbortSignal,
	fallbacks: Fallbacks,
	accountId: number | null = null
) {
	const release = reserve(owner);
	if (!release) return null;
	// a real event, not a comment: clients can't see comments (EventSource drops them), and a
	// client that hears nothing for a while knows the connection died without telling it
	return eventStream(signal, frame('ping', {}), (send, close) => {
		const client: Client = { userId, accountId, sessionKey, botId, fallbacks, send, close };
		clients.add(client);
		// a page still running an older build learns that a new one is out (#lib/appUpdate.ts):
		// every deploy restarts the server, so every open page reconnects and hears it
		send(frame('version', { version }));
		if (userId !== null) void sendUnreadCount(client);
		return () => {
			clients.delete(client);
			release();
		};
	});
}

/**
 * Ends the streams opened with these sessions or tokens. Like bot tokens, a session is only
 * checked when its stream opens, so this runs whenever sessions are deleted (sign out, revoke,
 * password change, ban).
 */
export function closeSessionStreams(keys: Iterable<string>) {
	const set = new Set(keys);
	if (set.size === 0) return;
	for (const client of [...clients])
		if (client.sessionKey !== null && set.has(client.sessionKey)) client.close();
}

/**
 * Ends the streams running as one of `profileIds`, opened by an account other than the profile
 * (an identity used by its owner or a member), or only by `accountId` when given. A stream acting
 * through `X-Act-As`, or a cookie session that switched profiles since, isn't found by its
 * session's acting_id: this matches what each stream was opened as.
 */
export function closeProfileStreams(profileIds: Iterable<number>, accountId?: number) {
	const ids = new Set(profileIds);
	if (ids.size === 0) return;
	for (const client of [...clients])
		if (
			client.userId !== null &&
			ids.has(client.userId) &&
			client.accountId !== null &&
			client.accountId !== client.userId &&
			(accountId === undefined || client.accountId === accountId)
		)
			client.close();
}

type BotClient = {
	botId: number;
	/** matches a mention of the bot, like MENTION_RE (#lib/mentions.ts), in any case */
	mention: RegExp;
	fallbacks: Fallbacks;
	send: (chunk: string) => void;
	close: () => void;
};

const botClients = new Set<BotClient>();

/**
 * The bot API stream: `mention`, `post` (by a followed profile), `message` (DM) and
 * `group_message` (in a group the bot is in) events.
 */
export function openBotStream(
	bot: { id: number; username: string },
	signal: AbortSignal,
	fallbacks: Fallbacks
) {
	// counted with the bot's /api/v1/stream streams
	const release = reserve({ key: `bot:${bot.id}`, max: MAX_STREAMS.bot });
	if (!release) return null;
	// a comment: the bot API's contract stays as it was
	return eventStream(signal, ': ping\n\n', (send, close) => {
		// usernames are [a-z0-9_], nothing to escape. same rule as MENTION_RE (#lib/mentions.ts)
		const client: BotClient = {
			botId: bot.id,
			mention: new RegExp(`(?<![a-zA-Z0-9_@/])@${bot.username}(?![a-zA-Z0-9_])`, 'i'),
			fallbacks,
			send,
			close
		};
		botClients.add(client);
		send(frame('ready', { id: bot.id, username: bot.username }));
		return () => {
			botClients.delete(client);
			release();
		};
	});
}

/**
 * Ends the open streams of these bots, both bot API streams and /api/v1/stream opened with a bot
 * token. The token is only checked when a stream opens, so this runs when it stops being valid
 * (a new token, a deleted bot or a banned owner) and when the bot is renamed, so its mentions are
 * matched against the new username.
 */
export function closeBotStreams(botIds: number[]) {
	const ids = new Set(botIds);
	for (const client of [...botClients]) if (ids.has(client.botId)) client.close();
	for (const client of [...clients])
		if (client.botId !== null && ids.has(client.botId)) client.close();
}

/** Whether a post mentions this bot or replies to one of its posts. */
export const mentionsBot = (
	post: Post,
	mention: RegExp,
	parentAuthor: number | null,
	botId: number
) => mention.test(post.content) || parentAuthor === botId;

async function publishToBots(post: Post) {
	if (botClients.size === 0) return;
	const authorId = (post.user as { id?: number }).id;
	const connected = [...new Set([...botClients].map((c) => c.botId))];
	const [followers, parent] = await Promise.all([
		authorId
			? db
					.select({ id: follows.follower_id })
					.from(follows)
					.where(and(eq(follows.followed_id, authorId), inArray(follows.follower_id, connected)))
			: [],
		post.reply_to
			? db.select({ user_id: posts.user_id }).from(posts).where(eq(posts.id, post.reply_to.id))
			: []
	]);
	const following = new Set(followers.map((f) => f.id));
	const parentAuthor = parent[0]?.user_id ?? null;
	const mention = chunk('mention', post);
	const followed = chunk('post', post);
	for (const client of [...botClients]) {
		if (client.botId === authorId) continue;
		if (mentionsBot(post, client.mention, parentAuthor, client.botId)) deliver(client, mention);
		if (following.has(client.botId)) deliver(client, followed);
	}
}

async function unreadCount(userId: number): Promise<number> {
	return db.$count(inbox, and(eq(inbox.user_id, userId), isNull(inbox.read_at)));
}

async function sendUnreadCount(client: Client) {
	if (client.userId === null) return;
	try {
		client.send(frame('notifications', { count: await unreadCount(client.userId) }));
		client.send(frame('messages_unread', await messagesUnread(client.userId)));
	} catch (e) {
		console.error('realtime: unread count failed', e);
	}
}

/** Sends an event to everyone connected. Payloads must be safe for anonymous viewers. */
export function broadcast(event: string, data: unknown) {
	if (clients.size === 0) return;
	const c = chunk(event, data);
	for (const client of [...clients]) deliver(client, c);
}

/**
 * Pushes the fresh unread count to the connected streams of these users: a `notifications` frame
 * to those of the profile itself (what old clients expect), and an `inbox` frame to every stream
 * of an account that can use the profile, so one that reads the whole inbox hears about all of
 * them (`{ profile: username, count, total }`, total over the account's profiles).
 */
export async function pushUnread(userIds: Iterable<number | null>) {
	const targets = new Set([...userIds].filter((id): id is number => id !== null));
	if (targets.size === 0) return;
	const accountsWatching = new Set<number>();
	for (const c of clients) if (c.accountId !== null) accountsWatching.add(c.accountId);
	// profile -> accounts watching that can use it (the same set as push.ts deliver)
	const watchers = new Map<number, number[]>();
	if (accountsWatching.size > 0) {
		const rows = (await db.execute(sql`
			SELECT id AS profile_id, COALESCE(owner_id, id) AS account_id FROM users
			WHERE id IN ${[...targets]} AND NOT bot
			UNION SELECT m.identity_id, m.account_id FROM identity_members m
			JOIN users i ON i.id = m.identity_id
			JOIN users o ON o.id = i.owner_id
			WHERE m.identity_id IN ${[...targets]} AND o.banned_at IS NULL
		`)) as unknown as { profile_id: number; account_id: number }[];
		for (const r of rows)
			if (accountsWatching.has(r.account_id))
				watchers.set(r.profile_id, [...(watchers.get(r.profile_id) ?? []), r.account_id]);
	}
	const totals = new Map<number, number>();
	for (const id of targets) {
		const own = [...clients].filter((c) => c.userId === id);
		const accounts = watchers.get(id) ?? [];
		if (own.length === 0 && accounts.length === 0) continue;
		const count = await unreadCount(id);
		const counts = frame('notifications', { count });
		for (const client of own) client.send(counts);
		if (accounts.length === 0) continue;
		const [row] = await db.select({ username: users.username }).from(users).where(eq(users.id, id));
		for (const account of accounts) {
			// once per account, however many of its profiles changed
			if (!totals.has(account)) totals.set(account, await accountUnreadTotal(account));
			const inboxFrame = frame('inbox', {
				profile: row?.username,
				count,
				total: totals.get(account)
			});
			for (const client of clients) if (client.accountId === account) client.send(inboxFrame);
		}
	}
}

/** Unread notifications over every profile of an account. */
async function accountUnreadTotal(accountId: number) {
	const ids = await accountProfileIds(accountId);
	return db.$count(inbox, and(inArray(inbox.user_id, ids), isNull(inbox.read_at)));
}

/** The `messages_unread` frame: unread messages, and unread reactions to the user's messages. */
async function messagesUnread(userId: number) {
	const [count, reactions] = await Promise.all([
		unreadMessageCount(userId),
		unreadReactionCount(userId)
	]);
	return { count, reactions };
}

/** Pushes the fresh unread message and reaction counts to the connected streams of this user. */
export async function pushUnreadMessages(userId: number) {
	const watching = [...clients].filter((c) => c.userId === userId);
	if (watching.length === 0) return;
	const counts = frame('messages_unread', await messagesUnread(userId));
	for (const client of watching) client.send(counts);
}

/** A direct message was sent: only its two participants may ever receive it. */
export async function publishMessage(
	message: ChatMessage,
	senderId: number,
	recipientId: number,
	senderName: string
) {
	try {
		const c = chunk('message', message);
		for (const client of [...clients]) {
			if (client.userId === senderId || client.userId === recipientId) deliver(client, c);
		}
		// a bot hears about what it receives, not about what it sent itself
		for (const client of [...botClients]) {
			if (client.botId === recipientId) deliver(client, c);
		}
		await pushUnreadMessages(recipientId);
		await sendMessagePush(recipientId, senderId, message, senderName);
	} catch (e) {
		console.error('realtime: publishMessage failed', e);
	}
}

/** A direct message was deleted: drop it from both participants' screens. */
export async function publishMessageDeleted(id: number, senderId: number, recipientId: number) {
	try {
		const deleted = frame('message_deleted', { id });
		for (const client of [...clients]) {
			if (client.userId === senderId || client.userId === recipientId) client.send(deleted);
		}
		// it may have been unread
		await pushUnreadMessages(recipientId);
	} catch (e) {
		console.error('realtime: publishMessageDeleted failed', e);
	}
}

/** A direct message's text was edited: only its two participants see the new one. */
export function publishMessageEdited(message: ChatMessage, participants: [number, number]) {
	sendTo(participants, 'message_edited', message);
}

/** A group message's text was edited: only the group's members see the new one. */
export function publishGroupMessageEdited(message: GroupMessage, members: number[]) {
	sendTo(members, 'group_message_edited', message);
}

/** The reactions to a direct message changed: only its two participants see them. */
export function publishMessageReactions(
	id: number,
	reactions: MessageReaction[],
	participants: [number, number]
) {
	sendTo(participants, 'message_reactions', { id, reactions });
}

/** The reactions to a group message changed: only the group's members see them. */
export function publishGroupMessageReactions(
	groupId: number,
	id: number,
	reactions: MessageReaction[],
	members: number[]
) {
	sendTo(members, 'group_message_reactions', { group_id: groupId, id, reactions });
}

/** Sends an event to the connected streams of these profiles only. */
function sendTo(userIds: number[], event: string, data: unknown) {
	const targets = new Set(userIds);
	const c = chunk(event, data);
	for (const client of [...clients]) {
		if (client.userId !== null && targets.has(client.userId)) deliver(client, c);
	}
}

/** Sends an event to the open streams of these bots, if any of them is one. */
function sendToBots(userIds: number[], event: string, data: unknown) {
	if (botClients.size === 0) return;
	const targets = new Set(userIds);
	const c = chunk(event, data);
	for (const client of [...botClients]) if (targets.has(client.botId)) deliver(client, c);
}

/**
 * Someone is writing a message (`typing`) or recording a voice note (`recording`): in a direct
 * conversation (`groupId` null) to `recipients`' only member, else in that group. Sent to the
 * web streams only: bots don't get typing events.
 */
export function publishTyping(
	from: { id: number; username: string; name: string },
	recipients: number[],
	groupId: number | null,
	action: TypingAction = 'typing'
) {
	sendTo(
		recipients.filter((id) => id !== from.id),
		'typing',
		{ group_id: groupId, user: { username: from.username, name: from.name }, action }
	);
}

export type TypingAction = 'typing' | 'recording';

/**
 * The recipient played a voice note of a direct message: its sender (and the recipient's other
 * screens) see `audio_played_at`.
 */
export function publishMessagePlayed(
	id: number,
	audioPlayedAt: Date,
	participants: [number, number]
) {
	sendTo(participants, 'message_played', { id, audio_played_at: audioPlayedAt });
}

/** An event for the web streams of one profile only (its own uploads, say). */
export function publishToProfile(userId: number, event: string, data: unknown) {
	sendTo([userId], event, data);
}

/** A group message was sent: only the group's current members may receive it. */
export async function publishGroupMessage(
	message: GroupMessage,
	senderId: number,
	members: number[],
	groupName: string
) {
	try {
		sendTo(members, 'group_message', message);
		const others = members.filter((id) => id !== senderId);
		// like for direct messages, a bot doesn't hear back what it sent
		sendToBots(others, 'group_message', message);
		for (const id of others) await pushUnreadMessages(id);
		await sendGroupMessagePush(senderId, others, message, groupName);
	} catch (e) {
		console.error('realtime: publishGroupMessage failed', e);
	}
}

/** A group message was deleted: drop it from the members' screens. */
export async function publishGroupMessageDeleted(groupId: number, id: number, members: number[]) {
	try {
		sendTo(members, 'group_message_deleted', { group_id: groupId, id });
		// it may have been unread
		for (const id of members) await pushUnreadMessages(id);
	} catch (e) {
		console.error('realtime: publishGroupMessageDeleted failed', e);
	}
}

/**
 * A group was renamed or its members changed: `members` is everyone affected, removed members
 * included, so their screens drop it. `events` are the lines this added to the chat ("Alice
 * added Bob"); they are never unread and send no push, but unread counts may have changed.
 */
export async function publishGroupUpdated(
	groupId: number,
	members: number[],
	events: GroupMessage[] = []
) {
	try {
		for (const event of events) {
			sendTo(members, 'group_message', event);
			// bots learn this way that they were added to (or removed from) a group
			sendToBots(members, 'group_message', event);
		}
		sendTo(members, 'group_updated', { id: groupId });
		for (const id of members) await pushUnreadMessages(id);
	} catch (e) {
		console.error('realtime: publishGroupUpdated failed', e);
	}
}

/**
 * A post was created: tell everyone, and update the parent's reply count and the unread counts
 * of the `notifications` it created (see notify.ts).
 */
export async function publishPost(postId: number, notifications: Notification[]) {
	try {
		const [post] = await getPosts({ postId });
		if (!post) return;
		broadcast('post', post);
		void publishToBots(post).catch((e) => console.error('realtime: publishToBots failed', e));
		if (post.reply_to) {
			const replies_count = await db.$count(posts, eq(posts.reply_to, post.reply_to.id));
			broadcast('counts', { id: post.reply_to.id, replies_count });
		}
		if (post.quote && !('deleted' in post.quote)) await publishQuotes(post.quote.id);
		await publishNotifications({ created: notifications, removed: [] });
	} catch (e) {
		console.error('realtime: publishPost failed', e);
	}
}

/**
 * Notifications were created or removed (see notify.ts): the recipients' unread counts. Their
 * pushes are sent by the push worker (pushOutbox.ts).
 */
export async function publishNotifications({ created, removed, read = [] }: NotificationChanges) {
	await pushUnread([...created, ...removed, ...read].map((n) => n.user_id));
}

/** The quote count of a post changed. */
async function publishQuotes(postId: number) {
	const quotes = await db.$count(posts, eq(posts.quote_of, postId));
	broadcast('counts', { id: postId, quotes });
}

export function publishDeleted(postId: number, replyTo: number | null, quoteOf: number | null) {
	broadcast('post_deleted', { id: postId });
	if (replyTo !== null) {
		db.$count(posts, eq(posts.reply_to, replyTo))
			.then((replies_count) => broadcast('counts', { id: replyTo, replies_count }))
			.catch((e) => console.error('realtime: publishDeleted failed', e));
	}
	if (quoteOf !== null)
		publishQuotes(quoteOf).catch((e) => console.error('realtime: publishDeleted failed', e));
}

/**
 * A post's likes changed: its count, and the like (and ratio) notifications a like created or the
 * one an unlike removed.
 */
export async function publishLikes(postId: number, total: number, changes: NotificationChanges) {
	try {
		broadcast('counts', { id: postId, likes: total });
		await publishNotifications(changes);
	} catch (e) {
		console.error('realtime: publishLikes failed', e);
	}
}

/**
 * A post's regiorgs changed: update its count everywhere, and the notifications (`changes`). When
 * `regiorgerId` regiorged it just now, the post goes out with who regiorged it (for followers'
 * feeds).
 */
export async function publishRegiorg(
	postId: number,
	total: number,
	regiorgerId: number | null,
	changes: NotificationChanges
) {
	try {
		broadcast('counts', { id: postId, regiorgs: total });
		await publishNotifications(changes);
		if (regiorgerId === null) return;
		const [[post], [regiorger]] = await Promise.all([
			getPosts({ postId }),
			db
				.select({ username: users.username, name: users.name })
				.from(users)
				.where(eq(users.id, regiorgerId))
		]);
		if (post && regiorger) broadcast('regiorg', { ...post, regiorged_by: regiorger });
	} catch (e) {
		console.error('realtime: publishRegiorg failed', e);
	}
}

/** Someone voted in the poll of a post: its fresh vote counts, in option order. */
export function publishPollVotes(postId: number, votes: number[]) {
	broadcast('poll', { id: postId, votes });
}

/** A profile was followed or unfollowed (`changes` of setFollowing): its badge. */
export async function publishFollow(changes: NotificationChanges) {
	try {
		await publishNotifications(changes);
	} catch (e) {
		console.error('realtime: publishFollow failed', e);
	}
}
