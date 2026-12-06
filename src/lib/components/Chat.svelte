<script lang="ts">
	import Reply from '@lucide/svelte/icons/reply';
	import Pencil from '@lucide/svelte/icons/pencil';
	import Copy from '@lucide/svelte/icons/copy';
	import Trash from '@lucide/svelte/icons/trash';
	import EllipsisVertical from '@lucide/svelte/icons/ellipsis-vertical';
	import { reservedStyle, sizeOf } from '#lib/imageSizes.js';
	import Ellipsis from '@lucide/svelte/icons/ellipsis';
	import ImageIcon from '@lucide/svelte/icons/image';
	import ImagePlay from '@lucide/svelte/icons/image-play';
	import Music from '@lucide/svelte/icons/music';
	import SendHorizontal from '@lucide/svelte/icons/send-horizontal';
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import X from '@lucide/svelte/icons/x';
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
	import { pastedFiles } from '#lib/clipboard.js';
	import { onMount, tick } from 'svelte';
	import Avatar from './Avatar.svelte';
	import LoadingScreen from './LoadingScreen.svelte';
	import UploadProgress from './UploadProgress.svelte';
	import AttachMenu from './AttachMenu.svelte';
	import AttachmentFrame from './AttachmentFrame.svelte';
	import type { AttachItem } from '#lib/attachMenu.js';
	import { Attachment, UploadError, uploadIds } from '#lib/attachment.svelte.js';
	import { isPhoto } from '#lib/shrinkPhoto.js';
	import { canEdit, editImage } from '#lib/photoEditor.svelte.js';
	import QuoteCard from './QuoteCard.svelte';
	import GifMedia from './GifMedia.svelte';
	import GifPicker from './GifPicker.svelte';
	import Button from './Button.svelte';
	import SongCard from './SongCard.svelte';
	import SongPicker from './SongPicker.svelte';
	import SongLinkOffer from './SongLinkOffer.svelte';
	import LyricsPicker from './LyricsPicker.svelte';
	import { deezerLinkOf, songBody, withLyrics } from '#lib/songs.js';
	import { shareGif } from '#lib/klipy.js';
	import { messagePreview } from '#lib/mediaPreview.js';
	import VoiceNotePlayer from './VoiceNotePlayer.svelte';
	import VoiceRecorder from './VoiceRecorder.svelte';
	import {
		isCurrent,
		play,
		stop as stopPlayback,
		wasPlayed,
		type Track
	} from '#lib/audioPlayer.svelte.js';
	import { VoiceNote, whenOnline } from '#lib/voiceNote.svelte.js';
	import { canRecord, voiceCapture } from '#lib/voiceRecorder.svelte.js';
	import { voiceDraftPrefix } from '#lib/voiceDraft.js';
	import { connection } from '#lib/connection.svelte.js';
	import { page as appPage } from '$app/state';
	import { onRealtime } from '#lib/realtime.js';
	import BottomNav from './BottomNav.svelte';
	import { keyboard as screenKeyboard, writingHandlers } from '#lib/keyboard.svelte.js';
	import { isMobile, messagesCount, user } from '#lib/store.js';
	import type {
		ChatMessage,
		ChatPeer,
		Gif,
		Song,
		GroupChat,
		GroupMessage,
		MessageReaction,
		MessageReplyTo
	} from '#lib/types.js';
	import MentionInput from './MentionInput.svelte';
	import { FEATURES_HEADER, api, errorOf } from '#lib/api.js';
	import { richText } from '#lib/richText.js';
	import { profileHover } from '#lib/profileCard.svelte.js';
	import { openImage } from '#lib/imageViewer.svelte.js';
	import { groupEventText } from '#lib/groupEvents.js';
	import { editable } from '#lib/messageEdits.js';
	import { calendarDay, dateReady, formatDate } from '#lib/time.svelte.js';
	import { cubicIn, quintOut } from 'svelte/easing';
	import { goBack } from '#lib/history.svelte.js';
	import {
		dmKey,
		groupKey,
		listenTyping,
		resetTyping,
		sendTyping,
		typingIn,
		typingText
	} from '#lib/typing.svelte.js';

	type Message = ChatMessage | GroupMessage;

	type Props = {
		initial: Message[];
		initialHasMore: boolean;
		/** a direct conversation: the other person */
		peer?: ChatPeer;
		/** direct conversations. me: I blocked them, peer: they blocked me */
		block?: { me: boolean; peer: boolean };
		/** a group chat */
		group?: GroupChat;
		/** the viewer muted this conversation: no push, not in the badge */
		muted?: boolean;
		/** the oldest message the viewer hasn't read: the chat opens there */
		firstUnreadId?: number | null;
	};

	let {
		initial,
		initialHasMore,
		peer,
		block,
		group,
		muted: initialMuted = false,
		firstUnreadId = null
	}: Props = $props();

	// the page is keyed on the conversation, so these only need their first value
	// svelte-ignore state_referenced_locally
	let blockedByMe = $state(block?.me ?? false);
	// svelte-ignore state_referenced_locally
	let muted = $state(initialMuted);
	// svelte-ignore state_referenced_locally
	const blockedByPeer = block?.peer ?? false;
	// svelte-ignore state_referenced_locally
	let messages = $state(initial);
	// svelte-ignore state_referenced_locally
	let hasMore = $state(initialHasMore);
	// svelte-ignore state_referenced_locally
	const groupId = group?.id ?? null;
	// svelte-ignore state_referenced_locally
	const peerUsername = peer?.username ?? '';
	// kept for the whole visit, like on Telegram: the line stays where the unread messages began
	// svelte-ignore state_referenced_locally
	const unreadFrom = firstUnreadId;
	/** the message the "Unread messages" line sits above, -1 when there is none or it isn't loaded */
	const unreadIndex = $derived(
		unreadFrom === null || (hasMore && (messages[0]?.id ?? 0) > unreadFrom)
			? -1
			: messages.findIndex((m) => m.id >= unreadFrom)
	);
	let unreadLine = $state<HTMLElement>();

	let list: HTMLDivElement;
	let textarea = $state<HTMLTextAreaElement>();
	let fileInput = $state<HTMLInputElement>();
	let content = $state('');
	/** messages on their way to the server, shown at the bottom until they land */
	let pending = $state<
		(Draft & {
			key: number;
			text: string;
			sentAt: number;
			at: Date;
			/** a voice note that couldn't be sent: why, and the bubble offers to retry */
			failed?: string;
		})[]
	>([]);
	let pendingKey = 0;
	// counts messages sent from here: replays the send button's paper plane flying off
	let sends = $state(0);
	/**
	 * Sent messages whose rise out of the input is still playing, by id, with how far along it is
	 * (a negative delay). The server usually answers well before it ends, and the pending bubble it
	 * started on goes away then: the message carries it on from there instead of cutting it short.
	 */
	let rising = $state<Record<number, number>>({});
	const SEND_IN_MS = 380;
	/** the visible height, which shrinks while the on-screen keyboard is open */
	let viewportHeight = $state<number | null>(null);
	// the on-screen keyboard is open: the bottom bar steps aside
	let keyboard = $state(false);
	// leaving the chat doesn't always blur the input first (it hides the bottom bar while focused)
	$effect(() => () => screenKeyboard.setWriting(false));
	// the header's three dots menu: mute, block or the group's info
	let optionsOpen = $state(false);
	let options: HTMLDivElement | undefined = $state();
	const unreadLabel = $derived(
		Intl.NumberFormat(undefined, { notation: 'compact' }).format($messagesCount)
	);
	let loadingOlder = false;
	let error = $state<string | null>(null);
	let attachments = $state<Attachment[]>([]);
	// KLIPY's settings, null when GIFs are off on this instance
	const gifConfig = $derived(appPage.data.gifs ?? null);
	let pickingGif = $state(false);
	// songs and lyrics, null when songs are off on this instance
	const musicConfig = $derived(appPage.data.music ?? null);
	// a song goes with the text of a message, not with images (GIFs and voice notes are sent apart)
	let song: (Song & { has_preview?: boolean }) | null = $state(null);
	let pickingSong = $state(false);
	let editingLyrics = $state(false);
	/** a Deezer track link that was just pasted into the field, offered as a song */
	let songLink: string | null = $state(null);
	// voice notes: the server processes audio and this browser can record
	let recordable = $state(false);
	const voiceOn = $derived(recordable && !!appPage.data.voiceNotes && !!$user);
	// the recorder covers the input
	let recording = $state(false);
	let errorTimeout: ReturnType<typeof setTimeout>;
	let dragging = $state(false);
	let dragDepth = 0;

	const MAX_IMAGES = 5;
	const MAX_BYTES = 10 * 1024 * 1024;
	const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|avif|bmp|ico|svg)$/i;

	const threadUrl =
		groupId !== null ? `/api/v1/groups/${groupId}` : `/api/v1/conversations/${peerUsername}`;
	const messagesUrl = `${threadUrl}/messages`;
	type ThreadPage = { items: Message[]; next_cursor: string | null };

	const QUICK_REACTIONS = ['❤️', '😂', '😮', '😢', '😡', '👍'];
	// swiping a message this far to the right replies to it, like on WhatsApp
	const SWIPE_REPLY = 60;
	const SWIPE_MAX = 90;
	const LONG_PRESS_MS = 450;
	const DOUBLE_TAP_MS = 300;

	let replyingTo = $state<Message | null>(null);
	/** the message whose text is being changed in the composer */
	let editing = $state<Message | null>(null);
	// the mic takes the send button's place while there is nothing to send
	const micSlot = $derived(
		voiceOn && !content.trim() && attachments.length === 0 && !song && !editing
	);
	/** what was typed before starting an edit, given back once it ends */
	let draftBeforeEdit = '';
	/** the message whose menu (reactions, reply, edit, copy, delete) is open, and where to show it */
	let menu = $state<{
		message: Message;
		top: number;
		above: boolean;
		left: number;
		right: number;
		mine: boolean;
		/** sent within the hour: the text can still change */
		editable: boolean;
	} | null>(null);
	let menuEl = $state<HTMLDivElement>();
	/** the message whose reactions list (who reacted with what) is open, and where to show it */
	let reactors = $state<{
		id: number;
		top: number;
		above: boolean;
		left: number;
		right: number;
		mine: boolean;
	} | null>(null);
	let reactorsEl = $state<HTMLDivElement>();
	// follows the live reactions, so the list updates while it's open
	const reactorsOf = $derived(
		reactors ? messages.find((m) => m.id === reactors?.id)?.reactions ?? [] : []
	);
	/** the message being swiped, and how far */
	let swipe = $state<{ id: number; dx: number } | null>(null);
	/** briefly outlined after jumping to it from a reply */
	let highlighted = $state<number | null>(null);
	let highlightTimeout: ReturnType<typeof setTimeout>;

	const senderOf = (m: Message) => (typeof m.sender === 'string' ? m.sender : m.sender.username);
	const isMine = (m: Message) =>
		groupId !== null ? senderOf(m) === $user?.username : senderOf(m) !== peerUsername;
	/** a group event ("Alice added Bob"), shown as a line rather than a bubble */
	const isEvent = (m: Message): m is GroupMessage => 'kind' in m && m.kind !== 'message';

	const canWrite = $derived(!blockedByMe && !blockedByPeer);

	// created_at arrives as a string over JSON
	const dateOf = (m: Message) => new Date(m.created_at);
	// days and times in the reader's zone (see time.svelte.ts), so the server renders what the
	// browser will and a message near midnight lands on the reader's day, not the server's
	const dayKey = (d: Date) => calendarDay(d).day;
	/** a message starts a new day: it gets a separator above it */
	const startsDay = (index: number) =>
		index === 0 || dayKey(dateOf(messages[index])) !== dayKey(dateOf(messages[index - 1]));
	const clock = (d: Date) => formatDate(d, { hour: '2-digit', minute: '2-digit' });
	const timeOf = (m: Message) => clock(dateOf(m));

	/**
	 * The message is the first of a run from the other side (in groups, from someone else): it
	 * gets more room above it, while a run's messages stay close like on Telegram. Day separators
	 * and event lines have their own margins.
	 */
	function startsRun(index: number) {
		const prev = messages[index - 1];
		if (!prev || startsDay(index) || isEvent(prev)) return false;
		return !joinedAbove(index);
	}

	/** The message continues the run of the one above it: same side, same sender, same day. */
	function joinedAbove(index: number) {
		const prev = messages[index - 1];
		const current = messages[index];
		if (!prev || !current || startsDay(index) || isEvent(prev) || isEvent(current)) return false;
		return isMine(prev) === isMine(current) && senderOf(prev) === senderOf(current);
	}

	/** The run goes on below: another message of it, or one of yours still on its way. */
	const joinedBelow = (index: number) =>
		index === messages.length - 1
			? pending.length > 0 && isMine(messages[index])
			: joinedAbove(index + 1);

	/**
	 * Bubbles of a run hug each other on the side of their sender, like on Telegram: tight corners
	 * where they meet, and a tail on the last one. The other side keeps its round corners.
	 */
	function bubbleShape(mine: boolean, above: boolean, below: boolean) {
		if (mine)
			return `${above ? 'rounded-tr-[4px]' : ''} ${below ? 'rounded-br-[4px]' : 'rounded-br-none'}`;
		return `${above ? 'rounded-tl-[4px]' : ''} ${below ? 'rounded-bl-[4px]' : 'rounded-bl-none'}`;
	}

	/** Today, Yesterday, a weekday within the week, else the date (with the year if not this one). */
	function dayLabel(d: Date) {
		const today = calendarDay(new Date());
		const day = calendarDay(d);
		const days = today.day - day.day;
		if (days === 0) return 'Today';
		if (days === 1) return 'Yesterday';
		if (days > 1 && days < 7) return formatDate(d, { weekday: 'long' });
		return formatDate(d, {
			day: 'numeric',
			month: 'long',
			year: day.year === today.year ? undefined : 'numeric'
		});
	}

	/** what a reply shows of a message: its text, or that it is a photo or GIF */
	const previewOf = (m: {
		content: string;
		images: number;
		gif?: unknown;
		audio_ms?: number | null;
		song?: { title: string } | null;
	}) => messagePreview({ ...m, gif: !!m.gif, song_title: m.song?.title });
	const replyNameOf = (sender: MessageReplyTo['sender']) =>
		sender.username === $user?.username ? 'You' : sender.name;
	const authorNameOf = (m: Message) =>
		isMine(m) ? 'yourself' : typeof m.sender === 'string' ? peer?.name ?? m.sender : m.sender.name;

	/** group chats suggest their members for @mentions, direct chats search everyone */
	const mentionSource = $derived(
		group
			? (query: string) =>
					group.members.filter(
						(m) =>
							m.username !== $user?.username &&
							(m.username.startsWith(query) || m.name.toLowerCase().startsWith(query))
					)
			: undefined
	);

	/** reactions with the same emoji together, in the order they first appeared */
	function groupReactions(reactions: MessageReaction[]) {
		const byEmoji = new Map<string, MessageReaction[]>();
		for (const r of reactions) byEmoji.set(r.emoji, [...(byEmoji.get(r.emoji) ?? []), r]);
		return [...byEmoji].map(([emoji, by]) => ({
			emoji,
			by,
			mine: by.some((r) => r.username === $user?.username)
		}));
	}

	const myReaction = (m: Message) => m.reactions.find((r) => r.username === $user?.username);

	/** Updates a message's reactions; reactions under the latest message keep it in view. */
	async function setReactions(id: number, reactions: MessageReaction[]) {
		const follow = isAtBottom();
		messages = messages.map((m) => (m.id === id ? { ...m, reactions } : m));
		await tick();
		if (follow) glideToBottom();
		// a reaction to your message is unread until you see the chat, like a message
		const message = messages.find((m) => m.id === id);
		if (message && isMine(message)) markRead();
	}

	/** Sets your reaction to a message; picking the one you already have takes it back. */
	async function react(message: Message, emoji: string) {
		menu = null;
		const me = $user;
		if (!me) return;
		const before = message.reactions;
		const removing = myReaction(message)?.emoji === emoji;
		const others = before.filter((r) => r.username !== me.username);
		// shown right away, the server's answer replaces it
		setReactions(
			message.id,
			removing
				? others
				: [...others, { emoji, username: me.username, name: me.name, avatar: me.avatar }]
		);
		try {
			const res = await fetch(`${messagesUrl}/${message.id}/reaction`, {
				method: removing ? 'DELETE' : 'PUT',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(removing ? {} : { emoji })
			});
			if (res.ok) {
				setReactions(message.id, (await res.json()).reactions);
				return;
			}
			showError(
				res.status === 403 || res.status === 429
					? (await errorOf(res)).message
					: 'Something went wrong.'
			);
		} catch {
			showError('Could not reach the server, check your connection.');
		}
		setReactions(message.id, before);
	}

	function startReply(message: Message) {
		menu = null;
		if (!canWrite) return;
		if (editing) stopEditing();
		replyingTo = message;
		textarea?.focus();
	}

	async function startEdit(message: Message) {
		menu = null;
		if (!canWrite || !editable(message.created_at)) return;
		if (!editing) draftBeforeEdit = content;
		replyingTo = null;
		editing = message;
		content = message.content;
		await tick();
		textarea?.focus();
		textarea?.setSelectionRange(content.length, content.length);
	}

	/** Leaves edit mode, giving back what was being typed before it. */
	function stopEditing() {
		editing = null;
		content = draftBeforeEdit;
		draftBeforeEdit = '';
	}

	/** A message's new version, from the server: its text, link card and edit time. */
	function replace(updated: Message) {
		messages = messages.map((m) =>
			m.id === updated.id
				? updated
				: m.reply_to?.id === updated.id
				? { ...m, reply_to: { ...m.reply_to, content: updated.content.slice(0, 200) } }
				: m
		);
	}

	/** what the shared player plays for a message's voice note */
	function trackOf(message: Message & { audio: NonNullable<Message['audio']> }): Track {
		const sender =
			typeof message.sender === 'string' ? (isMine(message) ? me() : peer) : message.sender;
		return {
			note: message.audio,
			sender: sender ?? { username: senderOf(message), name: senderOf(message), avatar: null },
			href: `${appPage.url.pathname}#message-${message.id}`,
			caption: message.content,
			onstart: () => markPlayed(message.id),
			onend: () => playNextAfter(message.id)
		};
	}
	const me = () =>
		$user ? { username: $user.username, name: $user.name, avatar: $user.avatar } : undefined;

	/** the recipient hasn't played a direct message's voice note (nor has this device) */
	const unplayed = (m: Message) =>
		!!m.audio && !isMine(m) && !('kind' in m) && !m.audio_played_at && !wasPlayed(m.audio);

	// listened receipts: the recipient tells the server the first time a note plays
	const markingPlayed = new Set<number>();
	function markPlayed(id: number) {
		const message = messages.find((m) => m.id === id);
		if (groupId !== null || !message || 'kind' in message || isMine(message)) return;
		if (message.audio_played_at || markingPlayed.has(id)) return;
		markingPlayed.add(id);
		api<{ id: number; audio_played_at: Date }>(
			`conversations/${encodeURIComponent(peerUsername)}/messages/${id}/played`,
			{ method: 'POST' }
		)
			.then(({ audio_played_at }) => setPlayed(id, audio_played_at))
			.catch(() => markingPlayed.delete(id));
	}

	function setPlayed(id: number, at: Date) {
		messages = messages.map((m) =>
			m.id === id && !('kind' in m) ? { ...m, audio_played_at: at } : m
		);
	}

	// a note played to the end: the next message goes on playing when it's a voice note from
	// the other side not played yet, like on WhatsApp
	function playNextAfter(id: number) {
		const index = messages.findIndex((m) => m.id === id);
		const next = index === -1 ? undefined : messages[index + 1];
		if (!next?.audio || isEvent(next) || isMine(next) || wasPlayed(next.audio)) return;
		if (!('kind' in next) && next.audio_played_at) return;
		play(trackOf(next as Message & { audio: NonNullable<Message['audio']> }));
	}

	async function saveEdit(message: Message) {
		const text = content.trim();
		stopEditing();
		if (text === message.content) return;
		if (!text && !message.images?.length && !message.gif && !message.audio) {
			showError('A message needs some text. Delete it instead.');
			return;
		}
		const before = messages.find((m) => m.id === message.id);
		if (!before) return;
		// shown right away, the server's answer replaces it
		replace({ ...before, content: text, edited_at: new Date() });
		try {
			const res = await fetch(`${messagesUrl}/${message.id}`, {
				method: 'PATCH',
				headers: { 'Content-Type': 'application/json', ...FEATURES_HEADER },
				body: JSON.stringify({ content: text })
			});
			if (res.ok) {
				replace(await res.json());
				return;
			}
			if (res.status === 404) {
				remove(message.id);
				return;
			}
			showError(
				res.status === 400 || res.status === 403 || res.status === 429
					? (await errorOf(res)).message
					: 'Something went wrong.'
			);
		} catch {
			showError('Could not reach the server, check your connection.');
		}
		replace(before);
	}

	/** Scrolls to the message a reply answers, loading older pages until it shows up. */
	async function jumpTo(id: number) {
		holdUnread = false;
		let target = document.getElementById(`message-${id}`);
		for (let pages = 0; !target && hasMore && pages < 10; pages++) {
			await loadOlder();
			await tick();
			target = document.getElementById(`message-${id}`);
		}
		if (!target) return;
		target.scrollIntoView({ block: 'center', behavior: 'smooth' });
		highlighted = id;
		clearTimeout(highlightTimeout);
		highlightTimeout = setTimeout(() => (highlighted = null), 1500);
	}

	function openMenu(message: Message, el: HTMLElement) {
		reactors = null;
		const rect = el.getBoundingClientRect();
		// below the message when there is no room above it
		const above = rect.top > 180;
		menu = {
			message,
			top: above ? rect.top : rect.bottom,
			above,
			left: rect.left,
			right: window.innerWidth - rect.right,
			mine: isMine(message),
			editable: isMine(message) && !isEvent(message) && editable(message.created_at)
		};
	}

	type MenuAction = { label: string; icon: 'reply' | 'edit' | 'copy' | 'delete'; run: () => void };

	/** What the menu offers for a message: replying and editing need the conversation open. */
	function menuActions(
		message: Message,
		{ mine, editable: canEdit }: { mine: boolean; editable: boolean }
	): MenuAction[] {
		const actions: MenuAction[] = [];
		if (canWrite) actions.push({ label: 'Reply', icon: 'reply', run: () => startReply(message) });
		if (canWrite && canEdit)
			actions.push({ label: 'Edit', icon: 'edit', run: () => startEdit(message) });
		if (message.content)
			actions.push({ label: 'Copy text', icon: 'copy', run: () => copyText(message) });
		if (mine)
			actions.push({
				label: 'Delete',
				icon: 'delete',
				run: () => {
					menu = null;
					deleteMessage(message);
				}
			});
		return actions;
	}

	/** The options button next to a message: opens its menu, or closes it when it's open. */
	function toggleMenu(message: Message, el: HTMLElement) {
		if (menu?.message.id === message.id) menu = null;
		else openMenu(message, el);
	}

	function openReactors(message: Message, el: HTMLElement) {
		menu = null;
		if (reactors?.id === message.id) {
			reactors = null;
			return;
		}
		const rect = el.getBoundingClientRect();
		// above the pills when there is room for a few rows, else below them
		const above = rect.top > 240;
		reactors = {
			id: message.id,
			top: above ? rect.top : rect.bottom,
			above,
			left: rect.left,
			right: window.innerWidth - rect.right,
			mine: isMine(message)
		};
	}

	async function copyText(message: Message) {
		menu = null;
		try {
			await navigator.clipboard.writeText(message.content);
		} catch {
			showError('Could not copy the message.');
		}
	}

	const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

	/** The menu grows out of the message it belongs to, and shrinks back into it, quicker. */
	function pop(
		_node: HTMLElement,
		{ above, leaving = false }: { above: boolean; leaving?: boolean }
	) {
		return {
			duration: reducedMotion() ? 0 : leaving ? 130 : 280,
			easing: leaving ? cubicIn : quintOut,
			css: (t: number) =>
				`opacity: ${t}; transform: translateY(${(1 - t) * (above ? 8 : -8)}px) scale(${
					0.88 + 0.12 * t
				})`
		};
	}

	// touch gestures on a message: swipe right to reply, long press for the menu, double tap for ❤️
	let gesture: {
		message: Message;
		el: HTMLElement;
		pointerId: number;
		x: number;
		y: number;
		moved: boolean;
		swiping: boolean;
		/** on a link, image or button, which keep their own taps */
		interactive: boolean;
	} | null = null;
	let pressTimer: ReturnType<typeof setTimeout>;
	let lastTap = { id: -1, time: 0 };
	// the click that ends a long press must not also open a link or an image
	let suppressClick = false;

	function onPointerDown(e: PointerEvent, message: Message) {
		suppressClick = false;
		// the menu still offers copying and deleting in a blocked conversation
		if (e.pointerType === 'mouse' || !e.isPrimary || voiceCapture.active) return;
		const el = e.currentTarget as HTMLElement;
		gesture = {
			message,
			el,
			pointerId: e.pointerId,
			x: e.clientX,
			y: e.clientY,
			moved: false,
			swiping: false,
			interactive: !!(e.target as Element).closest('a, button')
		};
		clearTimeout(pressTimer);
		pressTimer = setTimeout(() => {
			if (!gesture || gesture.moved) return;
			openMenu(gesture.message, gesture.el);
			navigator.vibrate?.(10);
			suppressClick = true;
			gesture = null;
		}, LONG_PRESS_MS);
	}

	function onPointerMove(e: PointerEvent) {
		if (!gesture || e.pointerId !== gesture.pointerId) return;
		const dx = e.clientX - gesture.x;
		const dy = e.clientY - gesture.y;
		if (!gesture.moved) {
			if (Math.hypot(dx, dy) < 8) return;
			gesture.moved = true;
			clearTimeout(pressTimer);
			// mostly sideways and to the right; anything else is the list scrolling
			gesture.swiping = canWrite && dx > 0 && Math.abs(dx) > Math.abs(dy) * 1.5;
			if (!gesture.swiping) {
				gesture = null;
				return;
			}
			gesture.el.setPointerCapture(e.pointerId);
		}
		const pulled = Math.max(0, dx);
		// past the threshold it resists, so it's clear that letting go now replies
		const next = Math.min(
			SWIPE_MAX,
			pulled < SWIPE_REPLY ? pulled : SWIPE_REPLY + (pulled - SWIPE_REPLY) * 0.3
		);
		if ((swipe?.dx ?? 0) < SWIPE_REPLY && next >= SWIPE_REPLY) navigator.vibrate?.(10);
		swipe = { id: gesture.message.id, dx: next };
	}

	function onPointerEnd(e: PointerEvent) {
		clearTimeout(pressTimer);
		if (!gesture || e.pointerId !== gesture.pointerId) return;
		const g = gesture;
		gesture = null;
		if (g.swiping) {
			if (e.type === 'pointerup' && (swipe?.dx ?? 0) >= SWIPE_REPLY) startReply(g.message);
			swipe = null;
			return;
		}
		if (e.type !== 'pointerup' || g.moved || g.interactive) return;
		const now = Date.now();
		if (!canWrite) return;
		if (lastTap.id === g.message.id && now - lastTap.time < DOUBLE_TAP_MS) {
			lastTap = { id: -1, time: 0 };
			// like Instagram, a double tap only ever adds the heart
			if (myReaction(g.message)?.emoji !== '❤️') react(g.message, '❤️');
		} else lastTap = { id: g.message.id, time: now };
	}

	/**
	 * Right click opens the message menu. A long press opens it on its own (onPointerDown), so the
	 * context menu the browser fires after it is only cancelled. Links, images and selected text
	 * keep the browser's menu (open in a new tab, save the image, copy the selection).
	 */
	function onContextMenu(e: MouseEvent, message: Message) {
		if (gesture || suppressClick) {
			e.preventDefault();
			return;
		}
		if ((e.target as Element).closest('a, img')) return;
		const row = e.currentTarget as HTMLElement;
		const selection = window.getSelection();
		if (selection && !selection.isCollapsed && row.contains(selection.anchorNode)) return;
		e.preventDefault();
		openMenu(message, row);
	}

	function onWindowPointerDown(e: PointerEvent) {
		const target = e.target as Element;
		// the chat's options menu closes on a press anywhere outside it
		if (optionsOpen && !options?.contains(target)) optionsOpen = false;
		// the options button toggles the menu itself
		if (menu && !menuEl?.contains(target) && !target.closest?.('[data-menu-trigger]')) menu = null;
		// the pills toggle the list themselves
		if (reactors && !reactorsEl?.contains(target) && !target.closest?.('[data-reactions]'))
			reactors = null;
	}

	const typingTarget = groupId !== null ? { group: groupId } : { to: peerUsername };
	const typers = $derived(typingIn(groupId !== null ? groupKey(groupId) : dmKey(peerUsername)));

	function onInput() {
		if (content.trim()) sendTyping(typingTarget);
	}

	// group chats: the 3 first other members, for the header
	const faces = $derived(
		group?.members.filter((m) => m.username !== $user?.username).slice(0, 3) ?? []
	);

	const merge = (current: Message[], incoming: Message[]) =>
		[...new Map([...current, ...incoming].map((m) => [m.id, m])).values()].sort(
			(a, b) => a.id - b.id
		);

	const scrollToBottom = () => (list.scrollTop = list.scrollHeight);

	// the frame of a glide to the bottom underway, if any
	let glide = 0;
	const GLIDE_MS = 320;
	const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

	/**
	 * Scrolls to the bottom gently, for a new message: jumping there moves everything at once. It
	 * aims at where the bottom is on every frame, as the message grows in and the input shrinks.
	 */
	function glideToBottom() {
		holdUnread = false;
		cancelAnimationFrame(glide);
		if (reducedMotion()) return scrollToBottom();
		const from = list.scrollTop;
		const start = performance.now();
		const step = (now: number) => {
			const t = Math.min(1, (now - start) / GLIDE_MS);
			const bottom = list.scrollHeight - list.clientHeight;
			list.scrollTop = from + (bottom - from) * easeInOut(t);
			glide = t < 1 ? requestAnimationFrame(step) : 0;
		};
		glide = requestAnimationFrame(step);
	}
	/** Scrolling by hand takes over from a glide, and from holding the unread line in place. */
	function stopGlide() {
		holdUnread = false;
		cancelAnimationFrame(glide);
		glide = 0;
	}
	const isAtBottom = () => list.scrollHeight - list.scrollTop - list.clientHeight < 80;

	// whether the view follows the bottom: images load after the first scroll and would
	// otherwise grow the list under the reader, leaving them mid-conversation
	let stick = true;
	// whether the view stays on the unread line: it was opened there, and the reader hasn't
	// scrolled yet while images above it load and push it down
	let holdUnread = false;
	// set while the chat is being opened, so scrolling there neither loads history nor marks read
	let opening = true;

	/** Puts the "Unread messages" line near the top; false when there is none. */
	function scrollToUnread() {
		if (!unreadLine) return false;
		list.scrollTop +=
			unreadLine.getBoundingClientRect().top - list.getBoundingClientRect().top - 10;
		return true;
	}

	/** Keeps the view where it was opened as the list grows: on the unread line, or at the bottom. */
	function keepPlace() {
		if (holdUnread) scrollToUnread();
		else if (stick && !glide) scrollToBottom();
	}

	/** Opens the conversation where the reader left off: the first unread message, else the bottom. */
	async function openAtUnread() {
		scrollToBottom();
		if (unreadFrom !== null) {
			// more unread than a page: load back to the first of them
			for (let pages = 0; hasMore && messages[0]?.id > unreadFrom && pages < 10; pages++)
				await loadOlder();
			await tick();
			holdUnread = scrollToUnread();
			stick = isAtBottom();
		}
		opening = false;
		markRead();
	}

	/** Images don't bubble load, so this listens in the capture phase. */
	function onMediaLoad() {
		keepPlace();
	}

	/** Lets a sent message finish the rise its pending bubble started. */
	function carryOn(id: number, sentAt: number) {
		const elapsed = performance.now() - sentAt;
		if (elapsed >= SEND_IN_MS || reducedMotion()) return;
		rising[id] = -elapsed;
		setTimeout(() => delete rising[id], SEND_IN_MS - elapsed + 50);
	}

	async function add(incoming: Message[], forceScroll = false) {
		const follow = forceScroll || isAtBottom();
		// our own message echoed by the stream before the send's answer: it replaces its pending
		// bubble (the oldest one with that text, they go out in order) right away
		for (const message of incoming) {
			if (!isMine(message) || messages.some((m) => m.id === message.id)) continue;
			const draft = pending.find(
				(p) =>
					p.text === message.content.trim() &&
					!!p.voice === !!message.audio &&
					!!p.gif === !!message.gif
			);
			if (!draft) continue;
			carryOn(message.id, draft.sentAt);
			pending = pending.filter((p) => p !== draft);
			if (draft.voice) settleVoice(draft.voice);
		}
		messages = merge(messages, incoming);
		await tick();
		if (follow) glideToBottom();
	}

	// set when there may be unread messages, cleared once the reader has seen the bottom
	let pendingRead = true;

	/** Marks the thread read, but only while the latest messages are on screen: someone reading older history hasn't seen the new ones. */
	function markRead() {
		pendingRead = true;
		if (opening || document.visibilityState !== 'visible' || !isAtBottom()) return;
		pendingRead = false;
		api(`${threadUrl}/read`, { method: 'POST' }).catch(() => {});
	}

	function onScroll() {
		menu = null;
		reactors = null;
		if (opening) return;
		if (!glide) stick = isAtBottom();
		if (list.scrollTop < 100) loadOlder();
		if (pendingRead && isAtBottom()) markRead();
	}

	async function toggleMute() {
		const muting = !muted;
		try {
			await api(`${threadUrl}/mute`, { method: muting ? 'PUT' : 'DELETE' });
			muted = muting;
		} catch (e) {
			showError(
				e instanceof TypeError
					? 'Could not reach the server, check your connection.'
					: 'Something went wrong.'
			);
		}
	}

	async function toggleBlock() {
		const blocking = !blockedByMe;
		if (
			blocking &&
			!confirm(`Block @${peerUsername}? Neither of you will be able to message the other.`)
		)
			return;
		try {
			await api(`users/${peerUsername}/block`, { method: blocking ? 'PUT' : 'DELETE' });
			blockedByMe = blocking;
		} catch (e) {
			showError(
				e instanceof TypeError
					? 'Could not reach the server, check your connection.'
					: 'Something went wrong.'
			);
		}
	}

	async function deleteMessage(message: Message) {
		const forWhom = groupId !== null ? 'everyone in the group' : 'both of you';
		if (!confirm(`Delete this message? It will be removed for ${forWhom}.`)) return;
		try {
			const res = await fetch(`${messagesUrl}/${message.id}`, {
				method: 'DELETE',
				headers: { 'Content-Type': 'application/json' }
			});
			// 404: already gone, e.g. deleted from another tab
			if (res.ok || res.status === 404) remove(message.id);
			else showError('Something went wrong.');
		} catch {
			showError('Could not reach the server, check your connection.');
		}
	}

	function remove(id: number) {
		messages = messages
			.filter((m) => m.id !== id)
			.map((m) => (m.reply_to?.id === id ? { ...m, reply_to: null } : m));
		if (replyingTo?.id === id) replyingTo = null;
		if (editing?.id === id) stopEditing();
		if (menu?.message.id === id) menu = null;
		if (reactors?.id === id) reactors = null;
	}

	/** Catches up on what the stream can't have delivered: it drops while the app is in the background. */
	async function sync() {
		try {
			const res = await fetch(messagesUrl, { headers: FEATURES_HEADER });
			if (!res.ok) return;
			const page: ThreadPage = await res.json();
			const latest = { messages: page.items, hasMore: page.next_cursor !== null };
			// drop what was deleted while the stream was down, within the span this page covers
			const oldest = latest.hasMore ? latest.messages[0]?.id ?? 0 : 0;
			const ids = new Set(latest.messages.map((m) => m.id));
			messages = messages.filter((m) => m.id < oldest || ids.has(m.id));
			const newest = messages.at(-1);
			// more than a page arrived: there would be a hole between the two lists
			if (newest && latest.messages.length > 0 && latest.messages[0].id > newest.id) {
				messages = [];
				hasMore = latest.hasMore;
			}
			await add(latest.messages);
			markRead();
		} catch {
			// offline: the next reconnect tries again
		}
	}

	async function loadOlder() {
		if (!hasMore || loadingOlder || messages.length === 0) return;
		loadingOlder = true;
		try {
			const res = await fetch(`${messagesUrl}?cursor=${messages[0].id}`, {
				headers: FEATURES_HEADER
			});
			if (res.ok) {
				const older: ThreadPage = await res.json();
				const height = list.scrollHeight;
				messages = merge(messages, older.items);
				hasMore = older.next_cursor !== null;
				await tick();
				// keep the viewer on the message they were reading
				list.scrollTop += list.scrollHeight - height;
			}
		} catch {
			// scrolling up again retries
		}
		loadingOlder = false;
	}

	function showError(message: string) {
		error = message;
		clearTimeout(errorTimeout);
		errorTimeout = setTimeout(() => (error = null), 4000);
	}

	function isImage(file: File) {
		return file.type.startsWith('image/') || (!file.type && IMAGE_EXT_RE.test(file.name));
	}

	function addFiles(files: Iterable<File>) {
		const added: Attachment[] = [];
		for (const file of files) {
			if (song) {
				showError('A message with a song can only have text.');
				break;
			}
			if (!isImage(file)) {
				showError(`${file.name || 'That file'} is not an image.`);
				continue;
			}
			// a photo is shrunk before it's sent (and the server answers if it's still too big)
			if (file.size > MAX_BYTES && !isPhoto(file)) {
				showError(`${file.name || 'Image'} is too big, max size is 10mb.`);
				continue;
			}
			if (attachments.length + added.length >= MAX_IMAGES) {
				showError(`You can attach at most ${MAX_IMAGES} images.`);
				break;
			}
			added.push(stage(file));
		}
		if (added.length) attachments = [...attachments, ...added];
	}

	/** starts uploading `file` as an attachment */
	function stage(file: File) {
		// uploaded right away, so sending doesn't wait for it
		const attachment = new Attachment(file);
		attachment.done.catch((e) => {
			// once it's part of a message, post reports it
			if (!attachments.includes(attachment)) return;
			showError(e instanceof UploadError ? e.message : 'Could not upload the image.');
			removeAttachment(attachment);
		});
		return attachment;
	}

	/** opens the photo editor; the edited copy replaces the attachment, uploaded anew */
	async function editAttachment(attachment: Attachment) {
		const file = await editImage(attachment.file);
		const i = attachments.indexOf(attachment);
		if (!file || i < 0) return;
		const next = stage(file);
		attachment.discard();
		attachments = [...attachments.slice(0, i), next, ...attachments.slice(i + 1)];
	}

	function removeAttachment(attachment: Attachment) {
		attachment.discard();
		attachments = attachments.filter((a) => a !== attachment);
	}

	function clearAttachments() {
		for (const a of attachments) a.discard();
		attachments = [];
	}

	function onFilesSelected() {
		if (!fileInput) return;
		addFiles(Array.from(fileInput.files ?? []));
		// lets the same file be picked again after removing it
		fileInput.value = '';
	}

	function onPaste(e: ClipboardEvent) {
		// an edited message keeps its images: there's no attaching while editing
		if (editing) return;
		const files = pastedFiles(e);
		if (files.length === 0) {
			// a Deezer track link goes into the text as any link would, and offers to become the song
			const link = canSong ? deezerLinkOf(e.clipboardData?.getData('text/plain') ?? '') : null;
			// once the text is in the field: the offer goes away when the link does
			if (link) setTimeout(() => content.includes(link) && (songLink = link));
			return;
		}
		e.preventDefault();
		addFiles(files);
	}

	type Draft = {
		content: string;
		replyingTo: Message | null;
		attachments: Attachment[];
		/** a GIF goes out on its own, as soon as it is picked */
		gif?: Gif | null;
		/** the search that found it, for KLIPY's share count */
		gifQuery?: string;
		/** a voice note, sent on its own like a GIF */
		voice?: VoiceNote | null;
		/** a song, sent with the text */
		song?: Song | null;
	};

	// messages go out one at a time, in order, while the input is already free for the next one
	let outbox = Promise.resolve();

	async function send() {
		if (editing) return saveEdit(editing);
		const text = content.trim();
		if (!text && attachments.length === 0 && !song) return;
		const draft: Draft = { content, replyingTo, attachments, song: song && $state.snapshot(song) };
		// cleared right away, so the next message can be typed while this one is on its way
		content = '';
		replyingTo = null;
		attachments = [];
		song = null;
		songLink = null;
		pickingSong = false;
		error = null;
		resetTyping(typingTarget);
		const key = pendingKey++;
		pending = [...pending, { ...draft, key, text, sentAt: performance.now(), at: new Date() }];
		sends++;
		outbox = outbox.then(() => post(draft, text, key));
		await tick();
		glideToBottom();
	}

	/** Sends a picked GIF right away, as a message of its own (what's typed stays in the input). */
	async function sendGif(gif: Gif, query: string) {
		pickingGif = false;
		const draft: Draft = { content: '', replyingTo, attachments: [], gif, gifQuery: query };
		replyingTo = null;
		error = null;
		const key = pendingKey++;
		pending = [...pending, { ...draft, key, text: '', sentAt: performance.now(), at: new Date() }];
		sends++;
		outbox = outbox.then(() => post(draft, '', key));
		await tick();
		glideToBottom();
	}

	/**
	 * Sends a recorded voice note, as a message of its own (what's typed stays in the input): it
	 * shows at once with its upload's progress, which started while recording. A voice note in a
	 * chat has no caption: the mic is only there while the field is empty (like WhatsApp).
	 */
	async function sendVoice(voice: VoiceNote) {
		voice.replyTo = replyingTo?.id ?? null;
		// saved as being sent: a reload brings it back as unsent, not for review
		voice.sending = true;
		const draft: Draft = { content: '', replyingTo, attachments: [], voice };
		replyingTo = null;
		error = null;
		resetTyping(typingTarget);
		queueVoice(draft);
		await tick();
		glideToBottom();
	}

	function queueVoice(draft: Draft, failed?: string) {
		const key = pendingKey++;
		pending = [
			...pending,
			{ ...draft, key, text: '', sentAt: performance.now(), at: new Date(), failed }
		];
		if (!failed) outbox = outbox.then(() => post(draft, '', key));
	}

	/** A voice note whose send didn't go through before (a reload): shown failed, to retry. */
	function restoreVoice(voice: VoiceNote) {
		const replyTo = messages.find((m) => m.id === voice.replyTo) ?? null;
		queueVoice({ content: '', replyingTo: replyTo, attachments: [], voice }, 'Not sent');
	}

	/** Tap to retry: the upload (if that failed) and the send. */
	function retryVoice(key: number) {
		const entry = pending.find((p) => p.key === key);
		if (!entry?.voice || !entry.failed) return;
		pending = pending.map((p) => (p.key === key ? { ...p, failed: undefined } : p));
		// a failed upload, or a note restored after a reload: up again (resuming what's there)
		if (entry.voice.status === 'failed' || !entry.voice.id) entry.voice.upload();
		const draft: Draft = {
			content: entry.content,
			replyingTo: entry.replyingTo,
			attachments: entry.attachments,
			voice: entry.voice
		};
		outbox = outbox.then(() => post(draft, entry.text, key));
	}

	function deleteVoice(key: number) {
		const entry = pending.find((p) => p.key === key);
		if (!entry?.voice) return;
		if (!confirm('Delete this voice message? It was not sent.')) return;
		if (isCurrent(pendingTrack(entry.voice).note)) stopPlayback();
		entry.voice.discard();
		pending = pending.filter((p) => p.key !== key);
	}

	/** The voice note went out: its draft goes. */
	function settleVoice(voice: VoiceNote) {
		// still playing: the recording stays until the page goes
		voice.sent(isCurrent(pendingTrack(voice).note));
	}

	/** what the shared player plays for a voice note on its way */
	const pendingTrack = (voice: VoiceNote): Track => ({
		note: {
			url: voice.url ?? '',
			duration_ms: voice.durationMs,
			waveform: voice.waveform,
			size: voice.size
		},
		sender: me() ?? { username: '', name: 'You', avatar: null }
	});

	// voice notes sent while the server still processed them (202): settled by the stream
	const deferred = new Map<
		string,
		{ key: number; voice: VoiceNote; poll: ReturnType<typeof setInterval> }
	>();

	function failPending(key: number, why: string) {
		pending = pending.map((p) => (p.key === key ? { ...p, failed: why } : p));
	}

	function deferVoice(upload: string, key: number, voice: VoiceNote) {
		const poll = setInterval(async () => {
			// the stream may be down: ask
			try {
				const res = await fetch(`/api/v1/uploads/audio/${upload}`);
				if (res.status === 404) return voiceFailed(upload, 'Could not send the voice message.');
				if (!res.ok) return;
				const status = (await res.json()) as { status: string; error?: string };
				if (status.status === 'sent') voiceSent(upload);
				else if (status.status === 'failed')
					voiceFailed(upload, status.error || 'Could not send the voice message.');
			} catch {
				// offline: the next poll
			}
		}, 10_000);
		deferred.set(upload, { key, voice, poll });
	}

	function voiceSent(upload: string) {
		const entry = deferred.get(upload);
		if (!entry) return;
		clearInterval(entry.poll);
		deferred.delete(upload);
		settleVoice(entry.voice);
		// the message itself comes with the stream; if it's down, from the server
		if (pending.some((p) => p.key === entry.key)) {
			pending = pending.filter((p) => p.key !== entry.key);
			sync();
		}
	}

	function voiceFailed(upload: string, why: string) {
		const entry = deferred.get(upload);
		if (!entry) return;
		clearInterval(entry.poll);
		deferred.delete(upload);
		failPending(entry.key, why);
	}

	async function post(draft: Draft, text: string, key: number) {
		const sentAt = pending.find((p) => p.key === key)?.sentAt ?? 0;
		const settle = () => (pending = pending.filter((p) => p.key !== key));
		const voice = draft.voice ?? null;
		const send = async (fresh: boolean) => {
			const uploads = await uploadIds(draft.attachments, fresh);
			let audio: string | null = null;
			if (voice) {
				// the server lost it (a restart): from the recording kept here
				if (fresh) voice.upload(true);
				audio = await voice.done;
				// offline: it waits for the network, the bubble says so
				await whenOnline();
			}
			return fetch(messagesUrl, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json', ...FEATURES_HEADER },
				body: JSON.stringify({
					content: text,
					reply_to: draft.replyingTo?.id ?? null,
					uploads,
					gif: draft.gif ?? null,
					...(draft.song ? { song: songBody(draft.song) } : {}),
					...(audio ? { audio } : {})
				})
			});
		};
		try {
			let res = await send(false);
			// the server let the images or the voice note expire (kept for a day, or lost on a
			// restart): upload again
			if (res.status === 410) res = await send(true);
			if (res.status === 202 && voice) {
				// still being processed: the stream says when it went out
				const { upload } = (await res.json()) as { upload: { id: string } };
				deferVoice(upload.id, key, voice);
				return;
			}
			if (res.ok) {
				const message = await res.json();
				// the stream may have delivered it already, and taken over the pending bubble
				if (pending.some((p) => p.key === key)) carryOn(message.id, sentAt);
				settle();
				// the pending bubble showed these until now
				for (const a of draft.attachments) a.release();
				if (voice) settleVoice(voice);
				if (draft.gif && gifConfig) shareGif(gifConfig, draft.gif.slug, draft.gifQuery ?? '');
				await add([message], true);
				return;
			}
			const why =
				res.status === 400 || res.status === 403 || res.status === 410 || res.status === 429
					? (await errorOf(res)).message
					: res.status === 413
					? 'Images are too big.'
					: 'Something went wrong.';
			// a voice note stays where it is, to retry
			if (voice) return failPending(key, why);
			showError(why);
		} catch (e) {
			const why =
				e instanceof UploadError ? e.message : 'Could not send the message, check your connection.';
			if (voice) return failPending(key, why);
			showError(why);
		}
		settle();
		// give back what didn't go out, without overwriting what was typed since. A failed upload is
		// dropped, it would only fail again
		if (!content.trim()) content = draft.content;
		for (const a of draft.attachments) if (a.failed) a.discard();
		attachments = [...draft.attachments.filter((a) => !a.failed), ...attachments];
		if (!song && draft.song && attachments.length === 0) song = draft.song;
		if (!replyingTo && draft.replyingTo && messages.some((m) => m.id === draft.replyingTo?.id))
			replyingTo = draft.replyingTo;
	}

	/**
	 * Tapping a button moves focus off the textarea, which closes the on-screen keyboard (and the
	 * send button reopened it right after). Cancelling the mousedown keeps the focus where it is.
	 */
	function keepFocus(e: MouseEvent) {
		if (document.activeElement === textarea) e.preventDefault();
	}

	// whether the last pointer was a finger: mouse users keep selecting text in the list
	let touching = false;
	function keepFocusOnTouch(e: MouseEvent) {
		// images open the viewer and links navigate: the keyboard can go there
		if (touching && !(e.target as Element).closest('a, img')) keepFocus(e);
	}

	// the "＋" left of the field: what can be attached besides a GIF and a voice note, which stay
	// inline. nothing to offer (editing, the image limit reached) hides it
	const canSong = $derived(!!musicConfig && !editing && !song && attachments.length === 0);
	const attachItems: AttachItem[] = $derived([
		...(!editing && !song && attachments.length < MAX_IMAGES
			? [
					{
						id: 'images',
						label: 'Images',
						hint: `Up to ${MAX_IMAGES} photos`,
						icon: ImageIcon,
						onselect: () => fileInput?.click()
					}
			  ]
			: []),
		...(canSong
			? [
					{
						id: 'song',
						label: 'Song',
						hint: 'Share a song, with its lyrics',
						icon: Music,
						onselect: () => {
							pickingGif = false;
							pickingSong = true;
						}
					}
			  ]
			: [])
	]);

	// the offer of a pasted Deezer link goes when the link does (or a song takes the place of it)
	$effect(() => {
		if (songLink && (!content.includes(songLink) || !canSong)) songLink = null;
	});

	function pickSong(picked: Song & { has_preview?: boolean }) {
		song = picked;
		pickingSong = false;
		pickingGif = false;
	}

	/** the pasted link becomes the song: it comes out of the text */
	function attachLinked(picked: Song & { has_preview?: boolean }) {
		if (songLink) content = content.replace(songLink, '').trim();
		songLink = null;
		pickSong(picked);
	}

	function onKeydown(e: KeyboardEvent) {
		// the voice recorder covers the field and takes the keys (VoiceRecorder)
		if (recording) return;
		if (e.key === 'Escape' && editing) {
			e.preventDefault();
			stopEditing();
			return;
		}
		if (e.key === 'Escape' && replyingTo) {
			e.preventDefault();
			replyingTo = null;
			return;
		}
		// on touch keyboards Enter is a new line, sending is the button's job
		if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !$isMobile) {
			e.preventDefault();
			send();
		}
	}

	// dropping works anywhere on the page: otherwise a slightly missed drop would make the
	// browser navigate away to the image
	const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');

	onMount(() => {
		const onDragEnter = (e: DragEvent) => {
			if (!hasFiles(e)) return;
			e.preventDefault();
			dragDepth++;
			dragging = true;
		};
		const onDragOver = (e: DragEvent) => {
			if (!hasFiles(e)) return;
			e.preventDefault();
			if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
		};
		const onDragLeave = (e: DragEvent) => {
			if (!hasFiles(e)) return;
			dragDepth = Math.max(0, dragDepth - 1);
			if (dragDepth === 0) dragging = false;
		};
		const onDrop = (e: DragEvent) => {
			if (!hasFiles(e)) return;
			e.preventDefault();
			dragDepth = 0;
			dragging = false;
			addFiles(Array.from(e.dataTransfer?.files ?? []));
		};
		window.addEventListener('dragenter', onDragEnter);
		window.addEventListener('dragover', onDragOver);
		window.addEventListener('dragleave', onDragLeave);
		window.addEventListener('drop', onDrop);
		listenTyping();
		openAtUnread();
		// with a mouse, start typing right away (the page is keyed, so this runs on every switch
		// too). Not on touch, where it would pop the keyboard up, and not if focus is elsewhere.
		// sveltekit blurs the clicked link before the update and skips its own focus reset when
		// something is focused, so this sticks
		const active = document.activeElement;
		if (matchMedia('(pointer: fine)').matches && (!active || active === document.body))
			textarea?.focus({ preventScroll: true });

		// fit the chat to what's visible above the keyboard: iOS (and Android without
		// interactive-widget) only shrink the visual viewport, leaving the input under the keyboard
		const vv = window.visualViewport;
		const fit = () => {
			// pinch zoom also shrinks it, and must stay free to pan
			if (!vv || vv.scale > 1.01) return;
			viewportHeight = vv.height;
			keyboard = window.innerHeight - vv.height > 120;
			// the browser scrolls the page to show the focused input; the chat now fits, undo that
			if (window.scrollY !== 0) window.scrollTo(0, 0);
		};
		fit();
		vv?.addEventListener('resize', fit);
		vv?.addEventListener('scroll', fit);
		// the list shrinks when the keyboard opens, the input grows or a bar (reply, typing,
		// attachments) shows up: keep the latest message in view if it was
		const resizes = new ResizeObserver(keepPlace);
		resizes.observe(list);
		const onPointer = (e: PointerEvent) => (touching = e.pointerType !== 'mouse');
		window.addEventListener('pointerdown', onPointer, true);
		const offs =
			groupId !== null
				? [
						onRealtime('group_message', async (message) => {
							if (message.group_id !== groupId) return;
							await add([message]);
							if (!isMine(message)) markRead();
						}),
						onRealtime('group_message_deleted', ({ group_id, id }) => {
							if (group_id === groupId) remove(id);
						}),
						onRealtime('group_message_edited', (message) => {
							if (message.group_id === groupId) replace(message);
						}),
						onRealtime('group_message_reactions', ({ group_id, id, reactions }) => {
							if (group_id === groupId) setReactions(id, reactions);
						})
				  ]
				: [
						onRealtime('message', async (message) => {
							if (message.sender !== peerUsername && message.recipient !== peerUsername) return;
							await add([message]);
							if (message.sender === peerUsername) markRead();
						}),
						onRealtime('message_deleted', ({ id }) => remove(id)),
						// ids are unique across conversations: only a message shown here is replaced
						onRealtime('message_edited', replace),
						// ids are unique across conversations: only a message shown here is updated
						onRealtime('message_reactions', ({ id, reactions }) => setReactions(id, reactions)),
						// ids are unique across conversations: only a message shown here is updated
						onRealtime('message_played', ({ id, audio_played_at }) =>
							setPlayed(id, audio_played_at)
						)
				  ];
		offs.push(
			onRealtime('open', sync),
			onRealtime('audio_sent', ({ upload }) => voiceSent(upload)),
			onRealtime('audio_failed', ({ upload, error }) => voiceFailed(upload, error))
		);
		recordable = canRecord();
		const onVisibility = () => {
			if (document.visibilityState === 'visible') sync();
		};
		document.addEventListener('visibilitychange', onVisibility);
		return () => {
			stopGlide();
			for (const off of offs) off();
			window.removeEventListener('dragenter', onDragEnter);
			window.removeEventListener('dragover', onDragOver);
			window.removeEventListener('dragleave', onDragLeave);
			window.removeEventListener('drop', onDrop);
			document.removeEventListener('visibilitychange', onVisibility);
			vv?.removeEventListener('resize', fit);
			vv?.removeEventListener('scroll', fit);
			resizes.disconnect();
			window.removeEventListener('pointerdown', onPointer, true);
			clearTimeout(errorTimeout);
			clearTimeout(highlightTimeout);
			clearTimeout(pressTimer);
			clearAttachments();
			for (const { poll } of deferred.values()) clearInterval(poll);
		};
	});
</script>

<svelte:window
	onpointerdown={onWindowPointerDown}
	onresize={() => {
		menu = null;
		reactors = null;
	}}
	onkeydown={(e) => {
		if (e.key === 'Escape') optionsOpen = false;
		if (e.key === 'Escape' && menu) menu = null;
		if (e.key === 'Escape' && reactors) reactors = null;
	}}
/>

{#if menu}
	{@const current = menu.message}
	{@const mineEmoji = myReaction(current)?.emoji}
	{@const above = menu.above}
	<div
		bind:this={menuEl}
		class="fixed z-50"
		style:top={`${menu.top}px`}
		style:left={menu.mine ? undefined : `${menu.left}px`}
		style:right={menu.mine ? `${menu.right}px` : undefined}
		style:transform={above ? 'translateY(calc(-100% - 5px))' : 'translateY(5px)'}
	>
		<div
			role="menu"
			tabindex="-1"
			aria-label="Message options"
			onmousedown={keepFocus}
			class="flex w-max max-w-[calc(100vw-20px)] flex-col gap-[5px] rounded-[5px] border border-accent bg-background p-[5px] outline-none"
			style:transform-origin={`${above ? 'bottom' : 'top'} ${menu.mine ? 'right' : 'left'}`}
			in:pop={{ above }}
			out:pop={{ above, leaving: true }}
		>
			{#if canWrite}
				<div class="flex gap-[2px] border-b border-line pb-[5px]">
					{#each QUICK_REACTIONS as emoji, i}
						<button
							type="button"
							role="menuitem"
							class="menu-emoji flex size-9 cursor-pointer items-center justify-center rounded-[5px] text-[1.3em] outline-none transition-[scale,background-color] duration-150 hover:scale-120 hover:bg-white/10 focus-visible:bg-white/10 active:scale-95 {mineEmoji ===
							emoji
								? 'bg-accent/30'
								: ''}"
							style:--i={i}
							aria-label={mineEmoji === emoji ? `Remove ${emoji}` : `React with ${emoji}`}
							onclick={() => react(current, emoji)}>{emoji}</button
						>
					{/each}
				</div>
			{/if}
			<div class="flex min-w-44 flex-col text-[0.9em]">
				{#each menuActions(current, menu) as action, i (action.label)}
					<button
						type="button"
						role="menuitem"
						class="menu-item flex cursor-pointer items-center gap-2.5 rounded-[5px] px-2.5 py-[7px] text-left outline-none transition-colors duration-150 hover:bg-white/5 focus-visible:bg-white/5 {action.icon ===
						'delete'
							? 'text-danger'
							: ''}"
						style:--i={i}
						onclick={action.run}
						>{#if action.icon === 'reply'}<Reply
								size={16}
							/>{:else if action.icon === 'edit'}<Pencil
								size={16}
							/>{:else if action.icon === 'copy'}<Copy size={16} />{:else}<Trash
								size={16}
							/>{/if}{action.label}</button
					>
				{/each}
			</div>
		</div>
	</div>
{/if}

{#if reactors && reactorsOf.length > 0}
	{@const current = messages.find((m) => m.id === reactors?.id)}
	<div
		bind:this={reactorsEl}
		role="dialog"
		tabindex="-1"
		onmousedown={keepFocus}
		aria-label="Reactions"
		class="fixed z-50 flex max-h-60 w-64 max-w-[calc(100vw-20px)] flex-col overflow-y-auto rounded-[5px] border border-accent bg-background p-[5px]"
		style:top={`${reactors.top}px`}
		style:left={reactors.mine ? undefined : `${reactors.left}px`}
		style:right={reactors.mine ? `${reactors.right}px` : undefined}
		style:transform={reactors.above ? 'translateY(calc(-100% - 5px))' : 'translateY(5px)'}
	>
		{#each reactorsOf as reaction (reaction.username)}
			{@const yours = reaction.username === $user?.username}
			{#if yours && canWrite && current}
				<button
					type="button"
					class="flex cursor-pointer items-center gap-2.5 rounded-[5px] p-[5px] text-left outline-none hover:bg-white/5 focus-visible:bg-white/5"
					aria-label={`Remove your ${reaction.emoji}`}
					onclick={() => {
						// read before closing: `current` follows `reactors` and is gone once it's null
						const message = current;
						const emoji = reaction.emoji;
						reactors = null;
						react(message, emoji);
					}}
				>
					<Avatar user={reaction} size={32} clickable={false} />
					<span class="flex min-w-0 flex-1 flex-col">
						<span class="truncate font-bold">You</span>
						<span class="truncate text-[0.85em] text-muted">Tap to remove</span>
					</span>
					<span class="text-[1.3em]">{reaction.emoji}</span>
				</button>
			{:else}
				<a
					class="flex items-center gap-2.5 rounded-[5px] p-[5px] text-inherit outline-none hover:bg-white/5 hover:no-underline focus-visible:bg-white/5"
					href={`/@${reaction.username}`}
				>
					<Avatar user={reaction} size={32} clickable={false} />
					<span class="flex min-w-0 flex-1 flex-col">
						<span class="truncate font-bold">{yours ? 'You' : reaction.name}</span>
						<span class="truncate text-[0.85em] opacity-70">@{reaction.username}</span>
					</span>
					<span class="text-[1.3em]">{reaction.emoji}</span>
				</a>
			{/if}
		{/each}
	</div>
{/if}

{#if dragging}
	<div
		class="pointer-events-none fixed inset-0 z-999 flex items-center justify-center bg-background/70 p-5 backdrop-blur-[2px]"
	>
		<div
			class="w-full max-w-[442px] rounded-md border-2 border-dashed border-accent p-10 text-center"
		>
			Drop images to attach
		</div>
	</div>
{/if}

<!-- on touch devices the bottom bar ends the column, right under the input, and reaches over the
	column's 20px bottom padding. in the flow rather than fixed: the chat's height follows the
	visual viewport, which a fixed bar doesn't (Safari's toolbar)
	120px: the fixed header's offset and the padding of the layout's main column; narrow screens
	hide the header in a chat (+layout), leaving only the padding. on mouse devices the chat fills
	its block (messages/+layout) -->
<div
	class="flex flex-col gap-2.5 not-pointer-coarse:h-full pointer-coarse:h-[calc(var(--vh,100dvh)-120px)] pointer-coarse:max-lg:h-[calc(var(--vh,100dvh)-40px-var(--bar))]"
	style:--vh={viewportHeight ? `${viewportHeight}px` : undefined}
>
	<div class="flex items-center gap-2.5 border-b border-line pb-2.5">
		<!-- the header (and its unread pill) is hidden here on narrow screens, so the way back shows it -->
		<a
			class="flex shrink-0 items-center gap-[5px] px-1 text-inherit hover:no-underline lg:hidden"
			href="/messages"
			onclick={(e) => {
				// back to the list it was opened from, not a new copy of it on top of the chat
				e.preventDefault();
				goBack('/messages');
			}}
			title={$messagesCount > 0
				? `Back to messages (${$messagesCount} unread)`
				: 'Back to messages'}
			><ArrowLeft size={22} />
			{#if $messagesCount > 0}
				<span
					class="rounded-full bg-accent px-1.5 text-[0.75em] leading-5 font-bold text-background"
					>{unreadLabel}</span
				>
			{/if}</a
		>
		{#if group}
			<a
				class="flex min-w-0 items-center gap-2.5 text-inherit hover:no-underline"
				href={`/messages/groups/${group.id}/settings`}
				title="Group info"
			>
				<div class="flex shrink-0 -space-x-3">
					{#each faces as face (face.username)}
						<Avatar user={face} size={32} clickable={false} />
					{/each}
				</div>
				<div class="min-w-0">
					<p class="truncate font-extrabold">{group.name}</p>
					<p class="truncate text-[0.85rem] opacity-70">{group.members.length} members</p>
				</div>
			</a>
		{:else if peer}
			<Avatar user={peer} size={40} />
			<a class="min-w-0 text-inherit" href={`/@${peer.username}`}>
				<p class="truncate font-extrabold">{peer.name}</p>
				<p class="truncate text-[0.85rem] opacity-70">@{peer.username}</p>
			</a>
		{/if}
		<div class="relative ml-auto flex shrink-0" bind:this={options}>
			<button
				type="button"
				class="flex size-8 cursor-pointer items-center justify-center rounded-[5px] opacity-70 outline-none hover:opacity-100 focus-visible:opacity-100"
				title="Chat options"
				aria-label="Chat options"
				aria-haspopup="menu"
				aria-expanded={optionsOpen}
				onclick={() => (optionsOpen = !optionsOpen)}><EllipsisVertical size="1.2em" /></button
			>
			{#if optionsOpen}
				<div
					class="absolute top-full right-0 z-50 mt-[5px] flex w-max flex-col rounded-[5px] border border-accent bg-background p-[5px] text-[0.9em]"
					role="menu"
				>
					<button
						type="button"
						role="menuitem"
						class="flex items-center gap-[5px] cursor-pointer rounded-[5px] px-2.5 py-[5px] text-left text-inherit outline-none hover:bg-white/5 hover:no-underline focus-visible:bg-white/5"
						title={muted
							? 'Muted: no notifications, not counted in the badge'
							: 'Stop notifications from this chat'}
						onclick={() => {
							optionsOpen = false;
							toggleMute();
						}}>{muted ? 'Unmute' : 'Mute'}</button
					>
					{#if group}
						<a
							role="menuitem"
							class="cursor-pointer rounded-[5px] px-2.5 py-[5px] text-left text-inherit outline-none hover:bg-white/5 hover:no-underline focus-visible:bg-white/5"
							href={`/messages/groups/${group.id}/settings`}>Info</a
						>
					{:else}
						<button
							type="button"
							role="menuitem"
							class="cursor-pointer rounded-[5px] px-2.5 py-[5px] text-left text-inherit outline-none hover:bg-white/5 hover:no-underline focus-visible:bg-white/5 {blockedByMe
								? ''
								: 'text-danger'}"
							onclick={() => {
								optionsOpen = false;
								toggleBlock();
							}}>{blockedByMe ? 'Unblock' : 'Block'}</button
						>
					{/if}
				</div>
			{/if}
		</div>
	</div>

	<!-- the mousedown handler only keeps the keyboard open -->
	<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
	<div
		class="flex min-h-0 flex-1 flex-col gap-[5px] overflow-x-hidden overflow-y-auto overscroll-contain"
		bind:this={list}
		onscroll={onScroll}
		onwheel={stopGlide}
		ontouchstart={stopGlide}
		onmousedown={keepFocusOnTouch}
		role="log"
		onloadcapture={onMediaLoad}
	>
		{#each messages as message, index (message.id)}
			{@const mine = isMine(message)}
			{@const author = typeof message.sender === 'string' ? null : message.sender}
			{@const newDay = startsDay(index)}
			{#if newDay}
				<div class="my-1.5 flex items-center gap-2.5 text-[0.8em] text-muted">
					<hr aria-hidden="true" class="flex-1 border-line" />
					<span class="font-bold {dateReady() ? '' : 'invisible'}">{dayLabel(dateOf(message))}</span
					>
					<hr aria-hidden="true" class="flex-1 border-line" />
				</div>
			{/if}
			{#if index === unreadIndex}
				<div
					class="my-1.5 flex items-center gap-2.5 text-[0.8em] text-accent"
					bind:this={unreadLine}
				>
					<hr aria-hidden="true" class="flex-1 border-accent" />
					<span class="font-bold">Unread messages</span>
					<hr aria-hidden="true" class="flex-1 border-accent" />
				</div>
			{/if}
			{#if isEvent(message)}
				<!-- someone joined, left, renamed the group… -->
				<p
					class="my-1.5 self-center text-center text-[0.8em] text-muted"
					title={formatDate(message.created_at)}
				>
					{groupEventText(message, $user?.username)}
				</p>
			{:else}
				<!-- in groups, name who wrote a run of messages from someone else -->
				{@const named =
					!!author &&
					!mine &&
					(newDay ||
						isEvent(messages[index - 1]) ||
						senderOf(messages[index - 1]) !== author.username)}
				{#if author && named}
					<div class="mt-2.5 flex items-center gap-[5px] self-start">
						<Avatar user={author} size={24} />
						<a class="text-[0.8em] font-bold text-inherit" href={`/@${author.username}`}
							>{author.name}</a
						>
					</div>
				{/if}
				{@const swiped = swipe?.id === message.id ? swipe.dx : 0}
				<!-- the time sits on the text's last line when it fits, like on Telegram -->
				{@const inlineMeta = !!message.content && !message.linked_post}
				<div
					id={`message-${message.id}`}
					style:animation-delay={message.id in rising ? `${rising[message.id]}ms` : undefined}
					class="group/row relative flex max-w-[85%] flex-col {message.id in rising
						? 'send-in'
						: ''} {mine ? 'items-end self-end' : 'items-start self-start'} {!named &&
					startsRun(index)
						? 'mt-2.5'
						: ''} {mine ? 'mr-2' : 'ml-2'}"
				>
					{#if swiped > 0}
						<!-- the reply arrow uncovered by swiping, solid once letting go replies -->
						<span
							class="absolute top-1/2 flex -translate-y-1/2"
							style:left={`${Math.min(swiped, SWIPE_REPLY) / 2 - 10}px`}
							style:opacity={Math.min(1, swiped / SWIPE_REPLY)}
							aria-hidden="true"><Reply size={20} /></span
						>
					{/if}
					<div
						class="flex max-w-full touch-pan-y items-center gap-[5px] {mine
							? 'flex-row-reverse'
							: ''} {swiped > 0 ? '' : 'transition-transform duration-150'}"
						style:transform={swiped > 0 ? `translateX(${swiped}px)` : undefined}
						onpointerdown={(e) => onPointerDown(e, message)}
						onpointermove={onPointerMove}
						onpointerup={onPointerEnd}
						onpointercancel={onPointerEnd}
						onclickcapture={(e) => {
							if (!suppressClick) return;
							suppressClick = false;
							e.preventDefault();
							e.stopPropagation();
						}}
						oncontextmenu={(e) => onContextMenu(e, message)}
						role="group"
					>
						<div
							class="relative flex min-w-0 flex-col gap-1.5 rounded-[10px] p-2.5 outline-offset-2 transition-[scale] duration-200 ease-out pointer-coarse:select-none [-webkit-touch-callout:none] {mine
								? 'bg-accent text-background'
								: 'bg-white/10'} {highlighted === message.id
								? 'outline-2 outline-foreground'
								: ''} {menu?.message.id === message.id ? 'scale-[1.02]' : ''} {editing?.id ===
							message.id
								? 'outline-2 outline-dashed outline-foreground/60'
								: ''} {bubbleShape(mine, joinedAbove(index), joinedBelow(index))}"
						>
							{#if !joinedBelow(index)}
								<!-- the tail of a run's last bubble, in the bubble's own color -->
								<svg
									aria-hidden="true"
									class="absolute bottom-0 {mine
										? '-right-2 -scale-x-100 fill-accent'
										: '-left-2 fill-white/10'}"
									width="8"
									height="14"
									viewBox="0 0 8 14"><path d="M8 0C8 7 6 11 0 14h8Z" /></svg
								>
							{/if}
							{#if message.reply_to}
								{@const reply = message.reply_to}
								<button
									type="button"
									class="flex min-w-0 cursor-pointer flex-col rounded-[5px] border-l-2 px-2.5 py-[5px] text-left text-[0.85em] outline-none {mine
										? 'border-background/60 bg-black/15'
										: 'border-accent bg-black/30'}"
									title="Go to the message"
									onclick={() => jumpTo(reply.id)}
								>
									<span class="font-bold">{replyNameOf(reply.sender)}</span>
									<span class="line-clamp-2 wrap-anywhere opacity-80">{previewOf(reply)}</span>
								</button>
							{/if}
							{#if message.images?.length}
								<!-- sized against the viewport, not the bubble: the bubble fits its content, and
								     firefox shrinks an image sized in % of such a box to nearly nothing. the
								     button is a block, not flex: firefox ignores an image flex item's max-height
								     when measuring its width, which collapses the bubble to a sliver -->
								<div
									class="grid max-w-full gap-1.5 {message.images.length > 1
										? 'w-[min(320px,60vw)] grid-cols-2'
										: ''}"
								>
									{#each message.images as image, i}
										<button
											type="button"
											class="block cursor-zoom-in overflow-hidden rounded-[5px] bg-black/20 outline-none"
											aria-label="Open image"
											onclick={() => openImage(message.images ?? [], i)}
										>
											<!-- a known size reserves the box, so the list doesn't move as it loads -->
											<img
												class="block {message.images.length > 1
													? 'aspect-square w-full object-cover'
													: 'max-h-[360px] max-w-[min(320px,60vw)] object-contain'}"
												style={message.images.length > 1
													? undefined
													: reservedStyle(sizeOf(message.image_sizes, i), 'min(320px, 60vw)', 360)}
												src={image}
												alt=""
												loading="lazy"
												draggable="false"
											/>
										</button>
									{/each}
								</div>
							{/if}
							{#if message.gif}
								<GifMedia gif={message.gif} maxHeight={360} maxWidth="min(320px, 60vw)" />
							{/if}
							{#if message.song}
								<!-- on its own dark ground, so it reads the same in both bubble colors -->
								<div class="w-[min(300px,62vw)]">
									<SongCard song={message.song} />
								</div>
							{:else if message.link_song}
								<!-- a pasted Deezer link, shown as the song it is -->
								<div class="w-[min(300px,62vw)]">
									<SongCard song={message.link_song} />
								</div>
							{/if}
							{#if message.audio}
								<!-- direct messages: the sender sees whether it was played -->
								<div class="w-[min(300px,62vw)]">
									<VoiceNotePlayer
										track={trackOf({ ...message, audio: message.audio })}
										tone={mine ? 'inverse' : 'default'}
										unplayed={unplayed(message)}
										played={mine && groupId === null && 'audio_played_at' in message
											? !!message.audio_played_at
											: undefined}
									/>
								</div>
							{/if}
							{#if message.content}
								<p class="wrap-anywhere whitespace-pre-wrap">
									{#each richText(message.content) as piece}{#if piece.type === 'link'}<a
												class={mine ? 'text-inherit underline' : ''}
												href={piece.url}
												target="_blank"
												rel="noopener noreferrer nofollow">{piece.url}</a
											>{:else if piece.type === 'mention'}<a
												class="font-bold {mine
													? 'text-inherit'
													: ''} {piece.username.toLowerCase() === $user?.username
													? 'rounded-[5px] bg-accent/25 px-[2px]'
													: ''}"
												href={`/@${piece.username.toLowerCase()}`}
												use:profileHover={piece.username.toLowerCase()}>@{piece.username}</a
											>{:else if piece.type === 'text'}{piece.text}{/if}{/each}{#if inlineMeta}<span
											aria-hidden="true"
											class="invisible inline-flex gap-2 pl-2.5 text-[0.7rem] select-none"
											>{#if message.edited_at}<span>edited</span>{/if}<span>{timeOf(message)}</span
											></span
										>{/if}
								</p>
							{/if}
							{#if message.linked_post}
								<!-- on its own dark ground, so it reads the same in both bubble colors -->
								<div class="rounded-[5px] bg-background text-foreground">
									<QuoteCard quote={message.linked_post} />
								</div>
							{/if}
							<!-- over the space the invisible copy at the end of the text keeps free -->
							<div
								class="flex items-center justify-end gap-2 text-[0.7rem] {inlineMeta
									? 'absolute right-2.5 bottom-2'
									: ''}"
							>
								{#if message.edited_at}
									<span class="opacity-60" title={`Edited ${formatDate(message.edited_at)}`}
										>edited</span
									>
								{/if}
								<!-- the day is on the separator, the full date on hover -->
								<time
									class="opacity-60 {dateReady() ? '' : 'invisible'}"
									datetime={dateOf(message).toISOString()}
									title={formatDate(dateOf(message))}>{timeOf(message)}</time
								>
							</div>
						</div>
						<!-- with a mouse: the menu and reply next to the message, on hover -->
						<div
							class="flex shrink-0 items-center opacity-0 transition-opacity duration-150 group-hover/row:opacity-100 focus-within:opacity-100 pointer-coarse:hidden {menu
								?.message.id === message.id
								? 'opacity-100'
								: ''}"
						>
							<button
								type="button"
								class="flex size-8 cursor-pointer items-center justify-center rounded-full opacity-70 outline-none hover:bg-white/10 hover:opacity-100"
								aria-label="Message options"
								title="React, reply, edit, copy or delete"
								aria-haspopup="menu"
								aria-expanded={menu?.message.id === message.id}
								data-menu-trigger
								onclick={(e) => {
									const bubble = e.currentTarget.parentElement?.previousElementSibling;
									if (bubble instanceof HTMLElement) toggleMenu(message, bubble);
								}}><Ellipsis size={18} class="text-foreground" /></button
							>
							{#if canWrite}
								<button
									type="button"
									class="flex size-8 cursor-pointer items-center justify-center rounded-full opacity-70 outline-none hover:bg-white/10 hover:opacity-100"
									aria-label="Reply"
									title="Reply"
									onclick={() => startReply(message)}><Reply size={18} /></button
								>
							{/if}
						</div>
					</div>
					{#if message.reactions.length > 0}
						<div class="relative z-1 -mt-2 flex flex-wrap gap-[5px] px-2.5" data-reactions>
							{#each groupReactions(message.reactions) as reaction (reaction.emoji)}
								<button
									type="button"
									class="flex cursor-pointer items-center gap-[3px] rounded-full border bg-background px-1.5 text-[0.8em] leading-6 outline-none {reaction.mine
										? 'border-accent'
										: 'border-line'}"
									title={reaction.by.map((r) => r.name).join(', ')}
									aria-label={`${reaction.emoji} ${reaction.by.length}, see who reacted`}
									aria-expanded={reactors?.id === message.id}
									onclick={(e) => {
										const row = e.currentTarget.parentElement;
										if (row) openReactors(message, row);
									}}
									>{reaction.emoji}{#if reaction.by.length > 1}<span class="text-muted"
											>{reaction.by.length}</span
										>{/if}</button
								>
							{/each}
						</div>
					{/if}
				</div>
			{/if}
		{:else}
			{#if pending.length === 0}
				<p class="m-auto text-center text-muted">Say hi to {group?.name ?? peer?.name}.</p>
			{/if}
		{/each}
		{#each pending as draft, i (draft.key)}
			{@const above = i > 0 || (messages.length > 0 && isMine(messages[messages.length - 1]))}
			{@const below = i < pending.length - 1}
			<!-- on its way: dimmed, with the loading mark beside it. It shows the time it was sent at,
				laid out like a sent message's, so the bubble keeps its size when the message lands -->
			<div
				class="send-in mr-2 flex max-w-[85%] flex-col items-end gap-[5px] self-end {draft.failed
					? ''
					: 'opacity-70'} {i === 0 && !above && messages.length > 0 ? 'mt-2.5' : ''}"
				aria-busy="true"
			>
				<div
					class="relative flex min-w-0 flex-col gap-1.5 rounded-[10px] bg-accent p-2.5 text-background {bubbleShape(
						true,
						above,
						below
					)}"
				>
					{#if !below}
						<!-- the tail of a run's last bubble, in the bubble's own color -->
						<svg
							aria-hidden="true"
							class="absolute bottom-0 -right-2 -scale-x-100 fill-accent"
							width="8"
							height="14"
							viewBox="0 0 8 14"><path d="M8 0C8 7 6 11 0 14h8Z" /></svg
						>
					{/if}
					{#if draft.replyingTo}
						<div
							class="flex min-w-0 flex-col rounded-[5px] border-l-2 border-background/60 bg-black/15 px-2.5 py-[5px] text-[0.85em]"
						>
							<span class="font-bold"
								>{isMine(draft.replyingTo) ? 'You' : authorNameOf(draft.replyingTo)}</span
							>
							<span class="line-clamp-2 wrap-anywhere opacity-80"
								>{previewOf({
									content: draft.replyingTo.content,
									images: draft.replyingTo.images?.length ?? 0,
									gif: draft.replyingTo.gif,
									audio_ms: draft.replyingTo.audio?.duration_ms ?? null,
									song: draft.replyingTo.song
								})}</span
							>
						</div>
					{/if}
					{#if draft.gif}
						<img
							class="max-h-[360px] max-w-[min(320px,60vw)] rounded-[5px] object-contain"
							src={draft.gif.poster}
							alt={draft.gif.title}
							referrerpolicy="no-referrer"
							draggable="false"
						/>
					{/if}
					{#if draft.song}
						<div class="w-[min(300px,62vw)]">
							<SongCard song={draft.song} link={false} />
						</div>
					{/if}
					{#if draft.voice}
						<div class="w-[min(300px,62vw)]">
							<VoiceNotePlayer track={pendingTrack(draft.voice)} tone="inverse" />
						</div>
					{/if}
					{#if draft.attachments.length}
						<!-- sized like a sent message's images, see there -->
						<div
							class="grid max-w-full gap-1.5 {draft.attachments.length > 1
								? 'w-[min(320px,60vw)] grid-cols-2'
								: ''}"
						>
							{#each draft.attachments as attachment (attachment.url)}
								<div class="relative {draft.attachments.length > 1 ? '' : 'w-fit'}">
									<img
										class="rounded-[5px] {draft.attachments.length > 1
											? 'aspect-square w-full object-cover'
											: 'max-h-[360px] max-w-[min(320px,60vw)] object-contain'}"
										src={attachment.url}
										alt=""
										draggable="false"
									/>
									{#if !attachment.id}
										<div
											class="absolute inset-0 flex items-center justify-center rounded-[5px] bg-black/50"
										>
											<UploadProgress progress={attachment.progress} />
										</div>
									{/if}
								</div>
							{/each}
						</div>
					{/if}
					<div class="absolute bottom-2 -left-6 flex">
						{#if draft.failed}
							<TriangleAlert size={16} class="text-danger" />
						{:else if draft.voice?.status === 'uploading'}
							<!-- the upload went on while recording: this is what's left -->
							<UploadProgress progress={draft.voice.progress} size={18} label="voice message" />
						{:else}
							<LoadingScreen size={14} />
						{/if}
					</div>
					{#if draft.text}
						<p class="wrap-anywhere whitespace-pre-wrap">
							{draft.text}<span
								aria-hidden="true"
								class="invisible inline-flex gap-2 pl-2.5 text-[0.7rem] select-none"
								>{clock(draft.at)}</span
							>
						</p>
					{/if}
					<div
						class="flex items-center justify-end gap-2 text-[0.7rem] {draft.text
							? 'absolute right-2.5 bottom-2'
							: ''}"
					>
						<span class="opacity-60">{clock(draft.at)}</span>
					</div>
				</div>
				{#if draft.voice && draft.failed}
					<div class="flex items-center gap-[5px] text-[0.8em]">
						<button
							type="button"
							class="cursor-pointer rounded-[5px] px-[5px] text-danger outline-none hover:underline focus-visible:underline"
							onclick={() => retryVoice(draft.key)}>{draft.failed}. Tap to retry</button
						>
						<button
							type="button"
							class="flex size-6 cursor-pointer items-center justify-center rounded-full opacity-70 outline-none hover:bg-white/10 hover:opacity-100"
							aria-label="Delete voice message"
							title="Delete"
							onclick={() => deleteVoice(draft.key)}><Trash size={14} /></button
						>
					</div>
				{:else if draft.voice && connection.state === 'offline'}
					<p class="text-[0.8em] text-muted">Waiting for a connection…</p>
				{/if}
			</div>
		{/each}
	</div>

	{#if typers.length > 0}
		<p class="-mb-[5px] truncate text-[0.8em] text-muted" aria-live="polite">
			{typingText(typers)}
		</p>
	{/if}

	{#if error}
		<p class="rounded-[5px] bg-danger p-2.5">{error}</p>
	{/if}

	{#if pickingGif && gifConfig && !editing}
		<GifPicker
			config={gifConfig}
			onpick={sendGif}
			onclose={() => (pickingGif = false)}
			height="h-[min(18rem,40vh,calc(var(--vv-height,100dvh)*0.35))]"
		/>
	{/if}

	{#if pickingSong && musicConfig && !editing}
		<SongPicker
			onpick={pickSong}
			onclose={() => (pickingSong = false)}
			height="h-[min(18rem,40vh,calc(var(--vv-height,100dvh)*0.35))]"
		/>
	{/if}

	{#if songLink && canSong && !pickingSong}
		<SongLinkOffer
			url={songLink}
			onattach={attachLinked}
			ondismiss={() => (songLink = null)}
			{keepFocus}
		/>
	{/if}

	{#if song}
		<AttachmentFrame label="Remove song" {keepFocus} onremove={() => (song = null)}>
			<div class="flex flex-col gap-2.5 p-2.5 pr-8">
				<SongCard {song} link={false} bare hasPreview={song.has_preview ?? true} />
				<Button
					size="sm"
					class="self-start"
					onmousedown={keepFocus}
					onclick={() => (editingLyrics = true)}
					>{song.lyrics ? 'Edit lyrics' : 'Add lyrics'}</Button
				>
			</div>
		</AttachmentFrame>
	{/if}

	{#if attachments.length > 0}
		<div class="flex flex-wrap gap-2.5">
			{#each attachments as attachment (attachment.url)}
				<AttachmentFrame
					class="size-16 overflow-hidden"
					label="Remove image"
					{keepFocus}
					onremove={() => removeAttachment(attachment)}
				>
					{#if canEdit(attachment.file)}
						<button
							type="button"
							class="block size-full cursor-pointer outline-none focus-visible:opacity-80"
							title="Edit image"
							aria-label="Edit image"
							onmousedown={keepFocus}
							onclick={() => editAttachment(attachment)}
						>
							<img class="size-full object-cover" src={attachment.url} alt="" />
							<span
								class="absolute bottom-0.5 left-0.5 flex size-5 items-center justify-center rounded-full bg-background/80"
								><Pencil size={11} /></span
							>
						</button>
					{:else}
						<img class="size-full object-cover" src={attachment.url} alt="" />
					{/if}
					{#if !attachment.id}
						<div
							class="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/50"
						>
							<UploadProgress progress={attachment.progress} />
						</div>
					{/if}
				</AttachmentFrame>
			{/each}
		</div>
	{/if}

	{#if editing && canWrite}
		<div
			class="edit-bar flex items-center gap-2.5 border-l-2 border-accent pl-2.5"
			role="presentation"
			onmousedown={keepFocus}
		>
			<button
				type="button"
				class="min-w-0 flex-1 cursor-pointer text-left text-[0.85em] outline-none"
				title="Go to the message"
				onclick={() => editing && jumpTo(editing.id)}
			>
				<p class="font-bold text-accent">Editing message</p>
				<p class="truncate text-muted">
					{previewOf({
						content: editing.content,
						images: editing.images?.length ?? 0,
						gif: editing.gif,
						audio_ms: editing.audio?.duration_ms ?? null,
						song: editing.song
					})}
				</p>
			</button>
			<button
				type="button"
				class="flex cursor-pointer items-center px-2.5 opacity-70 outline-none hover:opacity-100"
				aria-label="Cancel editing"
				title="Cancel editing"
				onclick={stopEditing}><X size={18} /></button
			>
		</div>
	{/if}

	{#if replyingTo && canWrite}
		<div
			class="flex items-center gap-2.5 border-l-2 border-accent pl-2.5"
			role="presentation"
			onmousedown={keepFocus}
		>
			<button
				type="button"
				class="min-w-0 flex-1 cursor-pointer text-left text-[0.85em] outline-none"
				title="Go to the message"
				onclick={() => replyingTo && jumpTo(replyingTo.id)}
			>
				<p class="font-bold">Replying to {authorNameOf(replyingTo)}</p>
				<p class="truncate text-muted">
					{previewOf({
						content: replyingTo.content,
						images: replyingTo.images?.length ?? 0,
						gif: replyingTo.gif,
						audio_ms: replyingTo.audio?.duration_ms ?? null,
						song: replyingTo.song
					})}
				</p>
			</button>
			<button
				type="button"
				class="flex cursor-pointer items-center px-2.5 opacity-70 outline-none hover:opacity-100"
				aria-label="Cancel reply"
				title="Cancel reply"
				onclick={() => (replyingTo = null)}><X size={18} /></button
			>
		</div>
	{/if}

	{#if blockedByMe}
		<p class="p-2.5 text-center text-muted">You blocked @{peerUsername}.</p>
	{:else if blockedByPeer}
		<p class="p-2.5 text-center text-muted">You can't message this user.</p>
	{:else}
		<form
			class="relative flex items-end gap-2.5"
			{...writingHandlers}
			onsubmit={(e) => {
				e.preventDefault();
				send();
			}}
			onpaste={onPaste}
		>
			<input
				bind:this={fileInput}
				onchange={onFilesSelected}
				type="file"
				accept="image/*"
				multiple
				hidden
			/>
			<AttachMenu
				items={attachItems}
				{keepFocus}
				label="Add to your message"
				title="Add to your message"
				buttonClass="flex size-[46px] shrink-0 cursor-pointer items-center justify-center rounded-[10px] border border-line bg-black/70 outline-none backdrop-blur-[2px] hover:border-accent focus-visible:border-accent"
			/>
			<div
				class="flex min-h-[46px] min-w-0 flex-1 items-center rounded-[10px] border border-line bg-black/70 backdrop-blur-[2px] focus-within:border-accent"
			>
				<MentionInput
					bind:value={content}
					bind:element={textarea}
					name=""
					placeholder={editing ? 'Edit your message' : 'Write a message'}
					label={editing ? 'Edit your message' : 'Write a message'}
					maxHeight="max-h-32"
					inputClass="bg-transparent px-2.5 py-2.5 outline-none"
					placement="above"
					source={mentionSource}
					onkeydown={onKeydown}
					oninput={onInput}
				/>
				{#if gifConfig && !editing && !song}
					<button
						type="button"
						title={pickingGif ? 'Close GIFs' : 'Send a GIF'}
						aria-label={pickingGif ? 'Close GIFs' : 'Send a GIF'}
						aria-pressed={pickingGif}
						onmousedown={keepFocus}
						onclick={() => {
							pickingSong = false;
							pickingGif = !pickingGif;
						}}
						class="flex shrink-0 cursor-pointer items-center self-end p-2.5 opacity-80 outline-none hover:opacity-100 focus-visible:text-accent"
						><ImagePlay
							size={20}
							strokeWidth={1.8}
							class={pickingGif ? 'text-accent' : ''}
						/></button
					>
				{/if}
			</div>
			{#if voiceOn && $user}
				<!-- the mic in the send button's place while there is nothing to send, and the
					recorder over the field -->
				<VoiceRecorder
					draftPrefix={voiceDraftPrefix(
						$user.id,
						groupId !== null ? `group:${groupId}` : `dm:${peerUsername}`
					)}
					{typingTarget}
					showMic={micSlot}
					bind:active={recording}
					me={{ username: $user.username, name: $user.name, avatar: $user.avatar }}
					onsend={sendVoice}
					onunsent={restoreVoice}
				/>
			{/if}
			{#if !micSlot && !recording}
				<button
					type="submit"
					title={editing ? 'Save' : 'Send'}
					aria-label={editing ? 'Save' : 'Send'}
					class="flex size-[46px] shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-[10px] bg-accent text-background outline-none hover:brightness-110 focus-visible:brightness-110"
					onmousedown={keepFocus}
					>{#key sends}<span class="flex {sends > 0 ? 'send-fly' : ''}"
							><SendHorizontal size={18} /></span
						>{/key}</button
				>
			{/if}
		</form>
	{/if}
	{#if editingLyrics && song}
		<LyricsPicker
			{song}
			lookup={musicConfig?.lyrics ?? false}
			onsave={(lines) => {
				if (song) song = withLyrics(song, lines);
				editingLyrics = false;
			}}
			onclose={() => (editingLyrics = false)}
		/>
	{/if}
	<!-- out of the way while a message is written, also where the page shrinks for the keyboard
		instead (Android) -->
	{#if !keyboard && !screenKeyboard.hideBar}
		<BottomNav joined />
	{/if}
</div>

<style>
	/* the menu's rows and reactions arrive one after the other, just behind the menu itself */
	.menu-item {
		animation: menu-item-in 320ms cubic-bezier(0.22, 1, 0.36, 1) backwards;
		animation-delay: calc(60ms + var(--i) * 35ms);
	}
	.menu-emoji {
		animation: menu-emoji-in 420ms cubic-bezier(0.34, 1.56, 0.64, 1) backwards;
		animation-delay: calc(30ms + var(--i) * 25ms);
	}
	.edit-bar {
		animation: menu-item-in 220ms cubic-bezier(0.22, 1, 0.36, 1);
	}
	/* a message just sent pops out of the corner its tail is on. Only scaled, with the bottom edge
		fixed: anything reaching below the list would make it taller for a moment, and the scroll to
		the bottom would follow it there and back */
	.send-in {
		transform-origin: bottom right;
		animation: send-in 380ms cubic-bezier(0.34, 1.4, 0.64, 1) backwards;
	}
	@keyframes send-in {
		from {
			opacity: 0;
			transform: scale(0.5);
		}
	}
	/* the paper plane flies off to the top right and a new one comes back in from the bottom left */
	.send-fly {
		animation: send-fly 420ms cubic-bezier(0.45, 0, 0.25, 1);
	}
	@keyframes send-fly {
		45% {
			opacity: 1;
			transform: translate(26px, -26px) scale(0.8);
		}
		46% {
			opacity: 0;
			transform: translate(-26px, 26px) scale(0.8);
		}
		55% {
			opacity: 1;
		}
	}
	@keyframes menu-item-in {
		from {
			opacity: 0;
			transform: translateY(4px);
		}
	}
	@keyframes menu-emoji-in {
		from {
			opacity: 0;
			transform: scale(0.4) translateY(6px);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.menu-item,
		.menu-emoji,
		.edit-bar,
		.send-in,
		.send-fly {
			animation: none;
		}
	}
</style>
