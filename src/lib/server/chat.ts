import type { ShareRecipient, User } from '#lib/types.js';
import { created, fail, rateLimit } from './api.js';
import { audioPending, sendWithAudio } from './stagedAudio.js';
import { assertStillAllowed } from './moderation.js';
import {
	addMembers,
	createGroup,
	createLimited,
	deleteGroupMessage,
	editGroupMessage,
	getGroup,
	getGroupConversations,
	firstUnreadGroupMessage,
	getGroupThread,
	isGroupMuted,
	manageLimited,
	markGroupRead,
	parseGroupName,
	parseUsernames,
	removeMember,
	renameGroup,
	resolveNewMembers,
	sendGroupMessage,
	setGroupMuted,
	toGroupChat,
	type GroupState
} from './groups.js';
import { removeUploads } from './images.js';
import {
	checkMessage,
	countMessage,
	hasImages,
	messageLimited,
	readMessageBody,
	readReplyTo,
	saveMessageImages
} from './messageInput.js';
import {
	isDirectMessageBetween,
	isGroupMessage,
	latestDirectReactions,
	latestGroupReactions,
	parseEmoji,
	reactionLimited,
	reactionPreview,
	setReaction,
	unreadReactionsByChat,
	type LatestReaction
} from './messageReactions.js';
import {
	deleteMessage,
	editMessage,
	findPeer,
	firstUnreadMessage,
	getBlock,
	getConversations,
	getThread,
	isDmMuted,
	markAudioPlayed,
	markThreadRead,
	mutedPeers,
	sendMessage,
	setDmMuted
} from './messages.js';
import {
	publishGroupMessage,
	publishGroupMessageDeleted,
	publishGroupMessageEdited,
	publishGroupMessageReactions,
	publishGroupUpdated,
	publishMessage,
	publishMessageDeleted,
	publishMessageEdited,
	publishMessagePlayed,
	publishMessageReactions,
	publishToProfile,
	publishTyping,
	pushUnreadMessages,
	type TypingAction
} from './realtime.js';
import { LIMITS } from './validation.js';
import { EDIT_WINDOW_MS } from '#lib/messageEdits.js';

/** Direct conversations and group chats, as the /api/v1 endpoints use them. */

const thrown = <T>(value: T | Response | null): T => {
	if (value instanceof Response) throw value;
	return value as T;
};

/** A page of a thread for the API: oldest first; `next_cursor` continues with older messages. */
const threadPage = <M extends { id: number }>({
	hasMore,
	messages
}: {
	hasMore: boolean;
	messages: M[];
}) => ({
	items: messages,
	next_cursor: hasMore && messages.length ? String(messages[0].id) : null
});

// ---------------------------------------------------------------------------------------------
// direct conversations

/** Whether a reaction is the latest thing that happened in a conversation last active at `at`. */
const isLatest = (reaction: LatestReaction | undefined, at: Date): reaction is LatestReaction =>
	!!reaction && new Date(reaction.created_at).getTime() > new Date(at).getTime();

/**
 * Every conversation of the profile: direct ones (with `muted`) and groups, latest first.
 * Reactions count as activity: one newer than the latest message moves the conversation up and
 * becomes its preview, and the unread ones to your messages are in `unread_reactions`.
 */
export async function listConversations(userId: number) {
	const [direct, groups, muted, unreadReactions, directReactions] = await Promise.all([
		getConversations(userId),
		getGroupConversations(userId),
		mutedPeers(userId),
		unreadReactionsByChat(userId),
		latestDirectReactions(userId)
	]);
	const groupReactions = await latestGroupReactions(
		userId,
		groups.map((g) => g.group.id)
	);
	const mutedSet = new Set(muted);
	return {
		direct: direct.map((c) => {
			const reaction = directReactions.get(c.peer.username);
			const unread_reactions = unreadReactions.direct.get(c.peer.username) ?? 0;
			const base = { ...c, muted: mutedSet.has(c.peer.username), unread_reactions };
			if (!isLatest(reaction, c.created_at)) return { ...base, reaction: null };
			return {
				...base,
				preview: reactionPreview(reaction, userId),
				mine: reaction.user_id === userId,
				created_at: reaction.created_at,
				reaction: reaction.emoji
			};
		}),
		groups: groups.map((g) => {
			const reaction = groupReactions.get(g.group.id);
			const unread_reactions = unreadReactions.groups.get(g.group.id) ?? 0;
			if (!isLatest(reaction, g.created_at)) return { ...g, unread_reactions, reaction: null };
			return {
				...g,
				unread_reactions,
				// the whole line, like an event's
				preview: reactionPreview(reaction, userId),
				event: true,
				sender: reaction.name,
				mine: reaction.user_id === userId,
				created_at: reaction.created_at,
				reaction: reaction.emoji
			};
		})
	};
}

// conversations offered first when sharing a post by message
const RECENT = 8;

/**
 * Where a post can be shared: `recent` holds the latest direct and group conversations, newest
 * first, `groups` every group the profile is in.
 */
export async function shareTargets(userId: number) {
	const [conversations, groupConversations] = await Promise.all([
		getConversations(userId),
		getGroupConversations(userId)
	]);
	const dated = [
		...conversations.map((c) => ({
			at: new Date(c.created_at).getTime(),
			to: { kind: 'user', peer: c.peer } satisfies ShareRecipient
		})),
		...groupConversations.map((g) => ({
			at: new Date(g.created_at).getTime(),
			to: { kind: 'group', group: g.group } satisfies ShareRecipient
		}))
	].sort((a, b) => b.at - a.at);
	return {
		recent: dated.slice(0, RECENT).map((d) => d.to),
		groups: groupConversations.map((g) => ({ kind: 'group' as const, group: g.group }))
	};
}

/** The other side of a conversation, or a 404. You can't talk to yourself. */
async function peerOf(me: User, username: string) {
	const peer = (await findPeer(username)) ?? fail(404, 'User not found');
	if (peer.id === me.id) fail(400, "You can't message yourself");
	return peer;
}

/** A direct conversation: who it is with, blocks either way and whether you muted it. */
export async function getConversation(me: User, username: string) {
	const peer = await peerOf(me, username);
	const [block, muted, firstUnread] = await Promise.all([
		getBlock(me.id, peer.id),
		isDmMuted(me.id, peer.id),
		firstUnreadMessage(me.id, peer.id)
	]);
	return {
		peer: { username: peer.username, name: peer.name, avatar: peer.avatar },
		// `me`: you blocked them, `peer`: they blocked you
		block,
		muted,
		// where the reader left off: clients open the conversation there
		first_unread_id: firstUnread
	};
}

/** A page of a direct conversation, oldest first: the latest messages, or the ones before `before`. */
export async function conversationMessages(me: User, username: string, before: number | null) {
	const peer = (await findPeer(username)) ?? fail(404, 'User not found');
	return threadPage(await getThread(me, peer, before));
}

// the bot API's message limit and bucket (see botLimited), so bots can't get more by using v1
const MAX_BOT_MESSAGES = 70;

/**
 * Reads a message body. Bots send text or voice notes only (no images, like in the bot API),
 * and count against its message limit (before the body is read).
 */
async function readMessage(locals: App.Locals, me: User, request: Request) {
	const bot = locals.auth === 'bot';
	if (bot) {
		if (request.headers.get('content-type')?.startsWith('multipart/form-data'))
			fail(403, "Bots can't attach images, send JSON");
		rateLimit(`bot:${me.id}:messages`, MAX_BOT_MESSAGES, 60_000, 'Messaging too fast');
	}
	const body = thrown(await readMessageBody(request, me.id));
	if (bot && hasImages(body)) fail(403, "Bots can't attach images");
	return body;
}

/** Who can't message whom: a 403 when either blocked the other. */
async function checkCanMessage(me: User, peer: { id: number }) {
	const block = await getBlock(me.id, peer.id);
	if (block.me) fail(403, 'Unblock this user to message them');
	if (block.peer) fail(403, "You can't message this user");
}

/**
 * Sends a direct message: JSON `{ content, uploads?, reply_to?, gif?, audio?, song? }` or multipart
 * with `images`. A 202 response when its voice note is still being processed (sendWithAudio).
 */
export async function sendDirect(locals: App.Locals, me: User, username: string, request: Request) {
	const body = await readMessage(locals, me, request);
	const withImages = hasImages(body);
	thrown(messageLimited(me.id, withImages));
	thrown(checkMessage(body, me.id));
	const replyTo = thrown(readReplyTo(body.fields));

	const peer = await peerOf(me, username);
	await checkCanMessage(me, peer);
	if (replyTo !== null && !(await isDirectMessageBetween(replyTo, me.id, peer.id)))
		fail(400, 'The message you are replying to is gone');

	countMessage(me.id, withImages);
	if (body.audio) {
		const result = await sendWithAudio(
			me.id,
			body.audio,
			'dm',
			async (audio, deferred) => {
				// sent later: they may have blocked each other, or the sender been muted, meanwhile
				if (deferred) {
					await assertStillAllowed(me.id, locals.accountId);
					await checkCanMessage(me, peer);
				}
				const message = await sendMessage(me, peer, body.content, [], replyTo, null, audio);
				void publishMessage(message, me.id, peer.id, me.name);
				return message;
			},
			(message) => ({ type: 'message', id: message.id }),
			(event, data) => publishToProfile(me.id, event, data)
		);
		return 'sent' in result ? created(result.sent) : audioPending(result.pending);
	}
	const images = thrown(await saveMessageImages(body, me.id));
	let message;
	try {
		message = await sendMessage(me, peer, body.content, images, replyTo, body.gif, null, body.song);
	} catch (e) {
		await removeUploads(images.map((i) => i.url));
		throw e;
	}
	void publishMessage(message, me.id, peer.id, me.name);
	return created(message);
}

// edits, per profile over direct and group messages together
const MAX_EDITS = 30;

/** The new text of an edited message: `{ content }`, trimmed and within the limit. */
function readEdit(body: Record<string, unknown>) {
	if (typeof body.content !== 'string') fail(400, 'content must be a string');
	const content = body.content.trim();
	if (content.length > LIMITS.messageContent)
		fail(400, `Messages can be at most ${LIMITS.messageContent} characters`);
	return content;
}

/** Turns what an edit service said went wrong into the error to send back. */
function edited<M>(result: M | 'gone' | 'expired' | 'empty'): M {
	// someone else's message and a missing one look the same, like for deleting
	if (result === 'gone') fail(404, 'Message not found');
	if (result === 'expired')
		fail(403, `Messages can only be edited for ${EDIT_WINDOW_MS / 60_000} minutes after sending`);
	if (result === 'empty') fail(400, 'Missing content');
	return result as M;
}

/** Changes the text of one of your own messages to `username`, within an hour of sending it. */
export async function editDirect(
	me: User,
	username: string,
	id: number,
	body: Record<string, unknown>
) {
	const content = readEdit(body);
	const peer = (await findPeer(username)) ?? fail(404, 'User not found');
	const block = await getBlock(me.id, peer.id);
	if (block.me || block.peer) fail(403, "You can't edit messages in this conversation");
	rateLimit(`message-edit:${me.id}`, MAX_EDITS, 60_000, 'Editing too fast');
	const message = edited(await editMessage(me, peer, id, content));
	publishMessageEdited(message, [me.id, peer.id]);
	return message;
}

/** Deletes one of your own messages of the conversation with `username`, for both sides. */
export async function deleteDirect(me: User, username: string, id: number) {
	const peer = (await findPeer(username)) ?? fail(404, 'User not found');
	const deleted = await deleteMessage(me.id, id, peer.id);
	// someone else's message and a missing one look the same: ids of others' messages stay private
	if (!deleted) fail(404, 'Message not found');
	await removeUploads(deleted.files);
	void publishMessageDeleted(id, me.id, deleted.recipient_id);
}

/**
 * Marks the voice note of a message `username` sent you as played (the first time counts), and
 * tells the sender. Idempotent.
 */
export async function playedDirect(me: User, username: string, id: number) {
	const peer = (await findPeer(username)) ?? fail(404, 'User not found');
	const result = await markAudioPlayed(me, peer, id);
	if (result === 'mine') fail(403, 'Only the recipient can mark a voice note as played');
	if (!result) fail(404, 'Voice note not found');
	if (result.changed) publishMessagePlayed(id, result.audio_played_at, [me.id, peer.id]);
	return { id, audio_played_at: result.audio_played_at };
}

/** Sets (`emoji`) or removes (null) your reaction to a message of the conversation. */
export async function reactDirect(me: User, username: string, id: number, rawEmoji: unknown) {
	const emoji = rawEmoji === null ? null : parseEmoji(rawEmoji);
	if (rawEmoji !== null && emoji === null) fail(400, 'emoji must be a single emoji');
	const peer = (await findPeer(username)) ?? fail(404, 'User not found');
	if (!(await isDirectMessageBetween(id, me.id, peer.id))) fail(404, 'Message not found');
	const block = await getBlock(me.id, peer.id);
	if (block.me || block.peer) fail(403, "You can't react in this conversation");
	thrown(reactionLimited(me.id));
	const { reactions, senderId } = await setReaction('direct', id, me.id, emoji);
	publishMessageReactions(id, reactions, [me.id, peer.id]);
	// a reaction to the peer's message is unread for them
	if (senderId !== null && senderId !== me.id) void pushUnreadMessages(senderId);
	return { reactions };
}

export async function readDirect(me: User, username: string) {
	const peer = (await findPeer(username)) ?? fail(404, 'User not found');
	if (await markThreadRead(me.id, peer.id)) void pushUnreadMessages(me.id);
}

export async function muteDirect(me: User, username: string, muted: boolean) {
	const peer = await peerOf(me, username);
	await setDmMuted(me.id, peer.id, muted);
	// its unread messages leave or join the badge
	void pushUnreadMessages(me.id);
	return { muted };
}

// the composer sends one every few seconds while someone is writing
const MAX_TYPING = 40;

/** What a typing request says you are doing: `{ "action": "recording" }`, or typing. */
export function readTypingAction(body: Record<string, unknown>): TypingAction {
	const action = body.action ?? 'typing';
	if (action !== 'typing' && action !== 'recording')
		fail(400, 'action must be "typing" or "recording"');
	return action;
}

/**
 * Tells the other side you are writing (or recording a voice note). Nothing is stored. Silent
 * for muted accounts.
 */
export async function typingDirect(
	locals: App.Locals,
	me: User,
	username: string,
	action: TypingAction = 'typing'
) {
	if (locals.muted) return;
	rateLimit(`typing:${me.id}`, MAX_TYPING);
	const peer = (await findPeer(username)) ?? fail(404, 'User not found');
	const block = await getBlock(me.id, peer.id);
	// blocked either way: they can't get your messages, so they don't see you writing either
	if (!block.me && !block.peer) publishTyping(me, [peer.id], null, action);
}

// ---------------------------------------------------------------------------------------------
// groups

/** A group you are in, or a 404: a missing group and one you aren't in look the same. */
export async function groupOf(me: Pick<User, 'id'>, id: number | null): Promise<GroupState> {
	const group = id === null ? null : await getGroup(id, me.id);
	return group ?? fail(404, 'Group not found');
}

/** A group's name, owner and members, and whether you muted it. */
export async function getGroupInfo(me: User, id: number | null) {
	const group = await groupOf(me, id);
	const [muted, firstUnread] = await Promise.all([
		isGroupMuted(group.id, me.id),
		firstUnreadGroupMessage(group.id, me.id)
	]);
	// first_unread_id: where the reader left off, clients open the chat there
	return { ...toGroupChat(group), muted, first_unread_id: firstUnread };
}

/** Creates a group chat: `{ name, members: [username, …] }`; you become its owner. */
export async function newGroup(me: User, body: Record<string, unknown>) {
	const parsed = parseGroupName(body.name);
	if ('error' in parsed) fail(400, parsed.error);
	const usernames = parseUsernames(body.members);
	if (!usernames) fail(400, 'members must be a list of usernames');
	thrown(createLimited(me.id));
	const others = thrown(await resolveNewMembers(me.id, usernames));
	if (others.length === 0) fail(400, 'Add at least one other person');
	if (others.length + 1 > LIMITS.groupMembers)
		fail(400, `Groups can have at most ${LIMITS.groupMembers} members`);
	const { id, events } = await createGroup(me.id, parsed.name, others);
	// the new group shows up in everyone's conversation list
	void publishGroupUpdated(id, [me.id, ...others], events);
	return getGroupInfo(me, id);
}

/** Renames the group: `{ name }`. Any member can. */
export async function renameGroupAs(me: User, id: number | null, rawName: unknown) {
	const group = await groupOf(me, id);
	const parsed = parseGroupName(rawName);
	if ('error' in parsed) fail(400, parsed.error);
	thrown(manageLimited(me.id));
	// nothing to say when it is the same name
	if (parsed.name !== group.name) {
		const events = await renameGroup(group.id, me.id, parsed.name);
		void publishGroupUpdated(
			group.id,
			group.members.map((m) => m.id),
			events
		);
	}
	return getGroupInfo(me, group.id);
}

export async function groupMessages(me: User, id: number | null, before: number | null) {
	const group = await groupOf(me, id);
	return threadPage(await getGroupThread(group.id, before));
}

/**
 * Sends a message to the group: JSON `{ content, uploads?, reply_to?, gif?, audio?, song? }` or
 * multipart. A 202 response when its voice note is still being processed (sendWithAudio).
 */
export async function sendToGroup(
	locals: App.Locals,
	me: User,
	id: number | null,
	request: Request
) {
	const body = await readMessage(locals, me, request);
	const withImages = hasImages(body);
	thrown(messageLimited(me.id, withImages));
	thrown(checkMessage(body, me.id));
	const replyTo = thrown(readReplyTo(body.fields));
	const group = await groupOf(me, id);
	if (replyTo !== null && !(await isGroupMessage(group.id, replyTo)))
		fail(400, 'The message you are replying to is gone');

	countMessage(me.id, withImages);
	if (body.audio) {
		const result = await sendWithAudio(
			me.id,
			body.audio,
			'dm',
			async (audio, deferred) => {
				// sent later: the members may have changed, or the sender been muted, meanwhile
				if (deferred) await assertStillAllowed(me.id, locals.accountId);
				const current = deferred ? await groupOf(me, group.id) : group;
				const message = await sendGroupMessage(
					current.id,
					me,
					body.content,
					[],
					replyTo,
					null,
					audio
				);
				void publishGroupMessage(
					message,
					me.id,
					current.members.map((m) => m.id),
					current.name
				);
				return message;
			},
			(message) => ({ type: 'group_message', id: message.id }),
			(event, data) => publishToProfile(me.id, event, data)
		);
		return 'sent' in result ? created(result.sent) : audioPending(result.pending);
	}
	const images = thrown(await saveMessageImages(body, me.id));
	let message;
	let current;
	try {
		// saving the images takes a while: the sender may have been removed meanwhile, and the
		// message goes to who is a member now
		current = await groupOf(me, group.id);
		message = await sendGroupMessage(
			current.id,
			me,
			body.content,
			images,
			replyTo,
			body.gif,
			null,
			body.song
		);
	} catch (e) {
		await removeUploads(images.map((i) => i.url));
		throw e;
	}
	void publishGroupMessage(
		message,
		me.id,
		current.members.map((m) => m.id),
		current.name
	);
	return created(message);
}

/** Changes the text of one of your own messages in the group, within an hour of sending it. */
export async function editInGroup(
	me: User,
	id: number | null,
	messageId: number,
	body: Record<string, unknown>
) {
	const content = readEdit(body);
	const group = await groupOf(me, id);
	rateLimit(`message-edit:${me.id}`, MAX_EDITS, 60_000, 'Editing too fast');
	const message = edited(await editGroupMessage(group.id, me.id, messageId, content));
	publishGroupMessageEdited(
		message,
		group.members.map((m) => m.id)
	);
	return message;
}

/** Deletes one of your own messages in the group. */
export async function deleteFromGroup(me: User, id: number | null, messageId: number) {
	const group = await groupOf(me, id);
	const deleted = await deleteGroupMessage(group.id, me.id, messageId);
	if (!deleted) fail(404, 'Message not found');
	await removeUploads(deleted.files);
	void publishGroupMessageDeleted(
		group.id,
		messageId,
		group.members.map((m) => m.id)
	);
}

/** Sets (`emoji`) or removes (null) your reaction to a group message. */
export async function reactInGroup(
	me: User,
	id: number | null,
	messageId: number,
	rawEmoji: unknown
) {
	const emoji = rawEmoji === null ? null : parseEmoji(rawEmoji);
	if (rawEmoji !== null && emoji === null) fail(400, 'emoji must be a single emoji');
	const group = await groupOf(me, id);
	// events (someone joined, left…) take no reactions
	if (!(await isGroupMessage(group.id, messageId))) fail(404, 'Message not found');
	thrown(reactionLimited(me.id));
	const { reactions, senderId } = await setReaction('group', messageId, me.id, emoji);
	publishGroupMessageReactions(
		group.id,
		messageId,
		reactions,
		group.members.map((m) => m.id)
	);
	// a reaction to someone else's message is unread for them
	if (senderId !== null && senderId !== me.id) void pushUnreadMessages(senderId);
	return { reactions };
}

export async function readGroup(me: User, id: number | null) {
	const group = await groupOf(me, id);
	if (await markGroupRead(group.id, me.id)) void pushUnreadMessages(me.id);
}

export async function muteGroup(me: User, id: number | null, muted: boolean) {
	const group = await groupOf(me, id);
	await setGroupMuted(group.id, me.id, muted);
	void pushUnreadMessages(me.id);
	return { muted };
}

/** Adds people to the group: `{ usernames: [username, …] }`. Any member can. */
export async function addToGroup(me: User, id: number | null, rawUsernames: unknown) {
	const group = await groupOf(me, id);
	const usernames = parseUsernames(rawUsernames);
	if (!usernames || usernames.length === 0) fail(400, 'usernames must be a list of usernames');
	thrown(manageLimited(me.id));
	const ids = thrown(await resolveNewMembers(me.id, usernames));
	const result = await addMembers(group.id, me.id, ids);
	if ('error' in result) fail(result.status ?? 400, result.error);
	if (result.added.length > 0)
		void publishGroupUpdated(
			group.id,
			[...group.members.map((m) => m.id), ...result.added],
			result.events
		);
	return getGroupInfo(me, group.id);
}

/** Leaves the group (your own username), or removes someone else (owner only). */
export async function removeFromGroup(me: User, id: number | null, username: string) {
	const group = await groupOf(me, id);
	const target = group.members.find((m) => m.username === username);
	if (!target) fail(404, 'Not a member of this group');
	if (target.id !== me.id && group.ownerId !== me.id)
		fail(403, 'Only the owner of the group can remove people');
	thrown(manageLimited(me.id));
	const result = await removeMember(group.id, me.id, target.id);
	if (result.deleted) await removeUploads(result.images);
	// the removed member is told too, so the group goes away from their screens
	if (result.removed)
		void publishGroupUpdated(
			group.id,
			group.members.map((m) => m.id),
			result.events
		);
}

export async function typingInGroup(
	locals: App.Locals,
	me: User,
	id: number | null,
	action: TypingAction = 'typing'
) {
	if (locals.muted) return;
	rateLimit(`typing:${me.id}`, MAX_TYPING);
	const group = await groupOf(me, id);
	publishTyping(
		me,
		group.members.map((m) => m.id),
		group.id,
		action
	);
}
