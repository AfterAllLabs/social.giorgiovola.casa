<script lang="ts">
	import ImageIcon from '@lucide/svelte/icons/image';
	import ChartNoAxesColumn from '@lucide/svelte/icons/chart-no-axes-column';
	import ImagePlay from '@lucide/svelte/icons/image-play';
	import SendHorizontal from '@lucide/svelte/icons/send-horizontal';
	import X from '@lucide/svelte/icons/x';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import ClipboardPaste from '@lucide/svelte/icons/clipboard-paste';
	import Mic from '@lucide/svelte/icons/mic';
	import Music from '@lucide/svelte/icons/music';
	import { canReadClipboard, clipboardImages, pastedFiles } from '#lib/clipboard.js';
	import { ACT_AS_HEADER, api, errorOf } from '#lib/api.js';
	import { actingAs, myProfiles } from '#lib/actingAs.svelte.js';
	import ProfilePicker from './ProfilePicker.svelte';
	import AttachMenu from './AttachMenu.svelte';
	import AttachmentFrame from './AttachmentFrame.svelte';
	import CharRing from './CharRing.svelte';
	import type { AttachItem } from '#lib/attachMenu.js';
	import { onMount, untrack } from 'svelte';
	import type { Gif, Post, QuotedPost, Song } from '#lib/types.js';
	import { shareGif } from '#lib/klipy.js';
	import { deezerLinkOf, songBody, withLyrics } from '#lib/songs.js';
	import GifPicker from './GifPicker.svelte';
	import SongPicker from './SongPicker.svelte';
	import SongCard from './SongCard.svelte';
	import SongLinkOffer from './SongLinkOffer.svelte';
	import LyricsPicker from './LyricsPicker.svelte';
	import MentionInput from './MentionInput.svelte';
	import QuoteCard from './QuoteCard.svelte';
	import Button from './Button.svelte';
	import Avatar from './Avatar.svelte';
	import LoadingScreen from './LoadingScreen.svelte';
	import UploadProgress from './UploadProgress.svelte';
	import ComposerVoice from './ComposerVoice.svelte';
	import VoiceNotePlayer from './VoiceNotePlayer.svelte';
	import { connection } from '#lib/connection.svelte.js';
	import { leavingPage, overlayEntry } from '#lib/history.svelte.js';
	import { voiceDraftPrefix } from '#lib/voiceDraft.js';
	import { VoiceNote, whenAudioSent, whenOnline } from '#lib/voiceNote.svelte.js';
	import { canRecord } from '#lib/voiceRecorder.svelte.js';
	import { isCurrent } from '#lib/audioPlayer.svelte.js';
	import { trackOf, VoiceSession } from '#lib/voiceSession.svelte.js';
	import { Attachment, UploadError, uploadIds } from '#lib/attachment.svelte.js';
	import { isPhoto } from '#lib/shrinkPhoto.js';
	import { canEdit, editImage } from '#lib/photoEditor.svelte.js';
	import Pencil from '@lucide/svelte/icons/pencil';
	import { user } from '#lib/store.js';
	import { getAvatar } from '#lib/utils.js';
	import {
		clearDraft,
		loadDraft,
		onProfileSwitch,
		saveDraft,
		type ComposerDraft
	} from '#lib/composerDraft.js';
	import { get } from 'svelte/store';
	import { page } from '$app/state';

	type Props = {
		/** Set to reply to a post instead of creating a top level one. */
		replyTo?: number | null;
		/** Set to quote a post (a quote regiorg): it is shown under the input. */
		quoteOf?: QuotedPost | null;
		/** Defaults to the message of the day set by the admins. */
		placeholder?: string;
		/** focuses the input when mounted (the full screen composer) */
		autofocus?: boolean;
		/** the reply bar fixed at the bottom of an open post (touch devices): a single field, with
		 * the buttons in a row under it once tapped */
		docked?: boolean;
		/** sits in a block of its own: no divider or space below it */
		alone?: boolean;
		/** the field's height limit (a tailwind class) */
		maxHeight?: string;
		/** the send button is the parent's, outside the form and tied to it with `form={formId}`
		 * (the full screen composer keeps it at the top, out of the keyboard's way) */
		formId?: string;
		oncreated?: (post: Post) => void;
	};

	let {
		replyTo = null,
		quoteOf = null,
		placeholder: placeholderProp,
		autofocus = false,
		docked = false,
		alone = false,
		maxHeight,
		formId,
		oncreated
	}: Props = $props();

	const placeholder = $derived(placeholderProp ?? page.data.motd ?? '');
	// KLIPY's settings, null when GIFs are off on this instance
	const gifConfig = $derived(page.data.gifs ?? null);
	// songs and lyrics, null when songs are off on this instance
	const musicConfig = $derived(page.data.music ?? null);

	/** the server's limit for a post's text (validation.ts) */
	const MAX_CONTENT = 2000;
	const MAX_IMAGES = 5;
	const MAX_BYTES = 10 * 1024 * 1024;
	const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|avif|bmp|ico|svg)$/i;

	const MAX_POLL_OPTIONS = 4;
	const MAX_POLL_OPTION = 80;
	const POLL_DURATIONS = [
		[60, '1 hour'],
		[6 * 60, '6 hours'],
		[24 * 60, '1 day'],
		[3 * 24 * 60, '3 days'],
		[7 * 24 * 60, '7 days']
	] as const;

	let content = $state('');
	// null when the post has no poll
	let pollOptions: string[] | null = $state(null);
	let pollMinutes = $state(24 * 60);
	let attachments: Attachment[] = $state([]);
	// a GIF takes the place of images: a post has one or the other
	let gif: Gif | null = $state(null);
	/** the search that found `gif`, for KLIPY's share count */
	let gifQuery = '';
	let pickingGif = $state(false);
	// a song takes the place of every other attachment: a post has one of them
	let song: (Song & { has_preview?: boolean }) | null = $state(null);
	let pickingSong = $state(false);
	let editingLyrics = $state(false);
	/** a Deezer track link that was just pasted into the field, offered as a song */
	let songLink: string | null = $state(null);
	let error: string | null = $state(null);
	type Draft = {
		key: number;
		content: string;
		attachments: Attachment[];
		gif: Gif | null;
		song: Song | null;
		gifQuery: string;
		pollOptions: string[] | null;
		pollMinutes: number;
		/** a voice note, the content being its caption */
		voice: VoiceNote | null;
		/** sent, and the server is still processing the voice note (a 202) */
		processing?: boolean;
	};
	/** posts on their way to the server, shown under the form until they land */
	let pending: Draft[] = $state([]);
	let pendingKey = 0;
	let dragging = $state(false);
	let dragDepth = 0;
	let fileInput: HTMLInputElement | undefined = $state();
	let textarea: HTMLTextAreaElement | undefined = $state();
	let form: HTMLFormElement | undefined = $state();
	// docked: the buttons show once the field is tapped, until a tap elsewhere with nothing written.
	// always with something written: a draft put back (coming back to the post, reopening the app)
	// fills the field without focusing it, and would have no way to be posted
	// the send button is always in view, beside the field, so a reply can always be posted
	// (SGC-54): only the attachment buttons fold away
	let expanded = $state(false);
	// touch keyboards only paste text: a menu row reads an image from the clipboard instead
	let canPaste = $state(false);
	let finePointer = $state(true);
	// docked, on a phone: only the "＋", with every tool in its menu
	let narrow = $state(false);
	const compact = $derived(docked && narrow);
	let errorTimeout: ReturnType<typeof setTimeout>;
	/** submits still running, waited for before switching profile */
	const inflight = new Set<Promise<void>>();

	/** which composer a saved draft belongs to */
	const draftKey = () =>
		replyTo != null ? `reply:${replyTo}` : quoteOf ? `quote:${quoteOf.id}` : 'post';

	const isEmpty = () =>
		!content.trim() && attachments.length === 0 && !gif && !song && !pollOptions && !voiceAttached;

	// what's written is saved as it's typed, so leaving the composer (a tap on the bottom bar right
	// under the reply bar, closing the full screen composer) doesn't lose it
	const SAVE_DELAY_MS = 800;
	/** the profile the draft is saved for; null while drafts aren't kept (hidden or signed out) */
	let owner: { id: number; username: string } | null = $state.raw(null);
	/** the composer the form holds the draft of: the open post can change under a mounted one */
	let currentKey = '';
	/** the composer a voice note recorded now belongs to (follows currentKey once the last one
	 * was put away) */
	let voiceKey = '';

	// ---- who posts: the context profile of the page (?as=) or else the profile in use, or any other
	// profile of the account picked from the avatar. the profile in use is no header; the drafts
	// stay the profile in use's, like the composer's own state
	const profiles = $derived(myProfiles());
	const contextName = $derived(actingAs()?.username ?? null);
	let picked: string | undefined = $state();
	const posterName = $derived(picked ?? contextName ?? $user?.username ?? '');
	const poster = $derived(profiles.find((p) => p.username === posterName));
	const asHeader = $derived(posterName && posterName !== $user?.username ? posterName : null);
	let choosing = $state(false);
	// a page in another context starts over with its own profile
	$effect(() => {
		void contextName;
		untrack(() => (picked = undefined));
	});
	// uploads belong to the profile that made them: moved to the one posting now
	let uploadedAs = untrack(() => asHeader);
	$effect(() => {
		const as = asHeader;
		untrack(() => {
			if (as === uploadedAs) return;
			uploadedAs = as;
			for (const a of attachments) a.reassign(as);
		});
	});

	// ---- voice notes: recorded hands free from the mic in the toolbar, the field is the caption
	let recordable = $state(false);
	// the server processes audio, this browser can record, and drafts can be kept
	const voiceOn = $derived(recordable && !!page.data.voiceNotes && !!owner);
	const voicePrefix = (key: string) =>
		owner ? voiceDraftPrefix(owner.id, `composer:${key}`) : null;
	const session = new VoiceSession(() => voicePrefix(voiceKey));
	/** recording or reviewing a voice note: no images, GIF or poll then */
	const voiceAttached = $derived(session.recorder.active);
	// ---- what can be attached now. a tool that can't be combined with what's attached is hidden
	// (a voice note takes a caption, nothing else; a GIF takes the place of images; the voice note
	// is posted by the profile in use), and comes back when the attachment is removed
	const canImages = $derived(!gif && !song && !voiceAttached && attachments.length < MAX_IMAGES);
	const canGif = $derived(!!gifConfig && attachments.length === 0 && !song && !voiceAttached);
	const canPoll = $derived(!pollOptions && !song && !voiceAttached);
	const canSong = $derived(
		!!musicConfig && !song && attachments.length === 0 && !gif && !pollOptions && !voiceAttached
	);
	const canPasteImage = $derived(canPaste && !finePointer && canImages);
	const canVoice = $derived(
		voiceOn &&
			!voiceAttached &&
			!asHeader &&
			attachments.length === 0 &&
			!gif &&
			!song &&
			!pollOptions
	);
	// for what bypasses the toolbar (a paste, a drop)
	const voiceOnly = 'A post with a voice note can only have a caption.';
	const songOnly = 'A post with a song can only have text.';
	const me = $derived(
		poster
			? { username: poster.username, name: poster.name, avatar: poster.avatar }
			: $user
			? { username: $user.username, name: $user.name, avatar: $user.avatar }
			: { username: '', name: 'You', avatar: null }
	);

	function startVoice() {
		if (!canVoice || session.shown) return;
		pickingGif = false;
		pickingSong = false;
		void session.startLocked();
	}

	// the back button while recording asks "Discard voice note?" (asked again instead of leaving
	// when answered no); a review stays attached like an image
	let reopening = $state(false);
	overlayEntry(
		'composer-voice',
		() => !reopening && session.capturing,
		() => {
			// leaving the page: it stops and stays a draft as the composer goes
			if (leavingPage() || !session.capturing || session.confirmDiscard()) return;
			reopening = true;
			setTimeout(() => (reopening = false));
		}
	);

	// (the docked bar's attachment buttons, see `expanded`)
	const tools = $derived(
		!docked ||
			expanded ||
			!!content.trim() ||
			attachments.length > 0 ||
			!!pollOptions ||
			session.shown ||
			!!gif ||
			!!song ||
			!!asHeader
	);
	/** false until the saved draft was looked at: saving before would overwrite it */
	let loaded = false;
	let destroyed = false;
	let saveTimer: ReturnType<typeof setTimeout> | undefined;

	const snapshot = (): ComposerDraft => ({
		key: currentKey,
		content,
		pollOptions: pollOptions && [...pollOptions],
		pollMinutes,
		files: attachments.map((a) => a.file),
		gif: gif && { ...gif },
		song: song && $state.snapshot(song),
		voice: session.note?.draftKey ?? null
	});

	/** Saves the draft now (or drops it once emptied). */
	function persist() {
		clearTimeout(saveTimer);
		saveTimer = undefined;
		// signed out or another profile meanwhile: it isn't this profile's draft anymore
		if (!owner || !loaded || get(user)?.id !== owner.id) return;
		if (!isEmpty()) saveDraft(owner.id, snapshot());
		// a post on its way keeps the saved draft until it lands, in case it comes back
		else if (pending.length === 0) clearDraft(owner.id, currentKey);
	}

	/**
	 * Puts back the draft saved for the composer `key`, if the form is still empty, and its voice
	 * note (saved apart, voiceDraft.ts). `away`: the previous composer's voice note being put away.
	 */
	async function restore(key: string, away: Promise<void> = Promise.resolve()) {
		loaded = false;
		currentKey = key;
		const draft = owner ? await loadDraft(owner, key) : null;
		await away;
		if (destroyed || currentKey !== key) return;
		voiceKey = key;
		loaded = true;
		if (draft && isEmpty()) {
			content = draft.content;
			pollOptions = draft.pollOptions;
			pollMinutes = draft.pollMinutes;
			gif = draft.gif ?? null;
			song = musicConfig ? draft.song ?? null : null;
			// uploaded again: uploads are temporary, and may belong to another profile
			addFiles(draft.files);
		}
		const prefix = voicePrefix(key);
		if (prefix && page.data.voiceNotes)
			await session.restoreDrafts(prefix, {
				gone: () => destroyed || currentKey !== key,
				prefer: draft?.voice,
				accept: () => attachments.length === 0 && !gif && !song && !pollOptions,
				message: 'Your voice note was kept: post it or delete it.'
			});
	}

	$effect(() => {
		// everything a draft holds
		void [
			content,
			pollMinutes,
			attachments.length,
			gif,
			song,
			pollOptions && [...pollOptions],
			session.note,
			voiceAttached
		];
		if (!loaded) return;
		clearTimeout(saveTimer);
		saveTimer = setTimeout(persist, SAVE_DELAY_MS);
	});

	// the post page keeps its reply composer when going to another post: switch drafts with it
	$effect(() => {
		const key = draftKey();
		if (!currentKey || key === currentKey) return;
		untrack(() => {
			persist();
			content = '';
			pollOptions = null;
			gif = null;
			song = null;
			pickingGif = false;
			pickingSong = false;
			editingLyrics = false;
			songLink = null;
			clearAttachments();
			// a voice note stays a draft of the post it was recorded for
			restore(key, session.putAway());
		});
	});

	/**
	 * Tapping a button would move focus off the field and close the on-screen keyboard (iOS doesn't
	 * focus buttons, so the bar would also fold before the tap lands). Keeps the focus where it is.
	 */
	function keepFocus(e: MouseEvent) {
		// a poll option too: leaving the bar's fields brings the bottom bar back (ReplyDock)
		if (docked && document.activeElement && form?.contains(document.activeElement))
			e.preventDefault();
	}

	function showError(message: string) {
		error = message;
		clearTimeout(errorTimeout);
		errorTimeout = setTimeout(() => (error = null), 4000);
	}

	function addOption() {
		if (pollOptions && pollOptions.length < MAX_POLL_OPTIONS) pollOptions = [...pollOptions, ''];
	}

	function removeOption(index: number) {
		if (pollOptions) pollOptions = pollOptions.filter((_, i) => i !== index);
	}

	function isImage(file: File) {
		return file.type.startsWith('image/') || (!file.type && IMAGE_EXT_RE.test(file.name));
	}

	function addFiles(files: Iterable<File>) {
		const added: Attachment[] = [];
		for (const file of files) {
			if (voiceAttached) {
				showError(voiceOnly);
				break;
			}
			if (gif) {
				showError('A post can have a GIF or images, not both.');
				break;
			}
			if (song) {
				showError(songOnly);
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
		if (added.length) {
			attachments = [...attachments, ...added];
			pickingGif = false;
			pickingSong = false;
		}
	}

	/** starts uploading `file` as an attachment */
	function stage(file: File) {
		// uploaded right away, so posting doesn't wait for it
		const attachment = new Attachment(file, asHeader);
		attachment.done.catch((e) => {
			// once it's part of a post, submit reports it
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
		const files = pastedFiles(e);
		// a Deezer track link goes into the text as any link would, and offers to become the song
		if (files.length === 0) {
			const link = canSong ? deezerLinkOf(e.clipboardData?.getData('text/plain') ?? '') : null;
			// once the text is in the field: the offer goes away when the link does
			if (link) setTimeout(() => content.includes(link) && (songLink = link));
			return;
		}
		e.preventDefault();
		addFiles(files);
	}


	async function pasteImage() {
		let files: File[];
		try {
			files = await clipboardImages();
		} catch {
			return showError('Could not read the clipboard.');
		}
		if (files.length === 0) return showError('There is no image to paste.');
		addFiles(files);
	}

	// dropping works anywhere on the page: otherwise a slightly missed drop would make the
	// browser navigate away to the image
	const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');

	onMount(() => {
		// synchronous, so that iOS still counts it as part of the tap and opens the keyboard
		if (autofocus) textarea?.focus();
		canPaste = canReadClipboard();
		recordable = canRecord();
		const fine = matchMedia('(pointer: fine)');
		const small = matchMedia('(max-width: 639px)');
		const onMedia = () => {
			finePointer = fine.matches;
			narrow = small.matches;
		};
		onMedia();
		fine.addEventListener('change', onMedia);
		small.addEventListener('change', onMedia);
		const unwatchMic = session.watchPermission();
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
		// a tap outside the bar folds it back, unless something is written
		const onPointerDown = (e: PointerEvent) => {
			if (docked && !form?.contains(e.target as Node) && isEmpty()) expanded = false;
		};
		window.addEventListener('pointerdown', onPointerDown);

		// a hidden composer (the home one on touch devices, which write from the full screen one)
		// would take the draft away from the visible one
		const me = get(user);
		if (me && form && form.getClientRects().length > 0)
			owner = { id: me.id, username: me.username };
		voiceKey = draftKey();
		restore(voiceKey);
		// the page may be closed or killed in the background without unmounting anything
		const onHide = () => persist();
		const onVisibility = () => document.visibilityState === 'hidden' && persist();
		window.addEventListener('pagehide', onHide);
		document.addEventListener('visibilitychange', onVisibility);

		const unregister = onProfileSwitch(async () => {
			// a post on its way either lands or comes back to the form, rather than being cut off
			await Promise.allSettled([...inflight]);
			// a voice note stays this profile's draft: its upload is this profile's
			await session.putAway();
			if (!owner || isEmpty()) return null;
			for (const a of attachments) a.unstage();
			return { ...snapshot(), voice: null, user: owner.id };
		});

		return () => {
			// before the attachments go: their files are part of the draft
			persist();
			destroyed = true;
			unwatchMic();
			fine.removeEventListener('change', onMedia);
			small.removeEventListener('change', onMedia);
			// closed mid-recording: it stops into review and stays a draft for next time
			session.dispose();
			unregister();
			window.removeEventListener('pagehide', onHide);
			document.removeEventListener('visibilitychange', onVisibility);
			window.removeEventListener('dragenter', onDragEnter);
			window.removeEventListener('dragover', onDragOver);
			window.removeEventListener('dragleave', onDragLeave);
			window.removeEventListener('drop', onDrop);
			window.removeEventListener('pointerdown', onPointerDown);
			clearTimeout(errorTimeout);
			clearAttachments();
			for (const draft of pending) for (const a of draft.attachments) a.release();
		};
	});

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

	const menuItems: AttachItem[] = $derived([
		// docked on a phone the toolbar has no room: they're all in the menu
		...(compact && canImages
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
		...(compact && canGif && !pickingGif
			? [
					{
						id: 'gif',
						label: 'GIF',
						hint: 'Search for a GIF',
						icon: ImagePlay,
						onselect: () => {
							pickingSong = false;
							pickingGif = true;
						}
					}
			  ]
			: []),
		...(compact && canVoice
			? [
					{
						id: 'voice',
						label: 'Voice note',
						hint: 'Record yourself',
						icon: Mic,
						onselect: startVoice,
						afterClose: true
					}
			  ]
			: []),
		...(canPoll
			? [
					{
						id: 'poll',
						label: 'Poll',
						hint: 'Ask a question, up to 4 options',
						icon: ChartNoAxesColumn,
						onselect: () => (pollOptions = ['', ''])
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
				: []),
			...(canPasteImage
				? [
					{
						id: 'paste',
						label: 'Paste image',
						hint: 'From your clipboard',
						icon: ClipboardPaste,
						onselect: pasteImage
					}
			  ]
			: [])
	]);

	function pickGif(picked: Gif, query: string) {
		gif = picked;
		gifQuery = query;
		pickingGif = false;
	}

	async function submit() {
		if (!content.trim() && attachments.length === 0 && !gif && !song && !voiceAttached) return;
		if (pollOptions && !content.trim()) return showError('A poll needs a question.');
		if (pollOptions?.some((o) => !o.trim())) return showError('Fill in every poll option.');
		// the recording was made as the profile in use: its upload isn't the other profile's
		if (voiceAttached && asHeader)
			return showError('A voice note is posted by the profile in use: pick it to post this one.');
		const as = asHeader;
		// the saved draft is exactly what's sent, and stays until the post lands
		persist();
		const submittedAt = Date.now();
		const draftOwner = owner;
		const key = currentKey;
		// a recording stops here and goes as it is; the recorder is free again at once
		const voice = voiceAttached ? await session.take() : null;
		if (voiceAttached || (!voice && !content.trim() && attachments.length === 0 && !gif && !song))
			return;
		if (voice) {
			// saved as being sent: a reload brings it back to the composer, not twice
			voice.sending = true;
			if (voice.status === 'failed') voice.upload();
		}
		const draft: Draft = {
			key: pendingKey++,
			content,
			attachments,
			gif,
			gifQuery,
			song: song && $state.snapshot(song),
			pollOptions: pollOptions && [...pollOptions],
			pollMinutes,
			voice
		};
		// cleared right away: the post shows as pending below while it is on its way
		content = '';
		attachments = [];
		gif = null;
		song = null;
		songLink = null;
		pickingGif = false;
		pickingSong = false;
		pollOptions = null;
		error = null;
		pending = [draft, ...pending];
		const settle = () => (pending = pending.filter((p) => p.key !== draft.key));
		const send = async (fresh: boolean) => {
			const uploads = await uploadIds(draft.attachments, fresh);
			let audio: string | null = null;
			if (voice) {
				// the server lost it (a restart, expired): from the recording kept here
				if (fresh) voice.upload(true);
				audio = await voice.done;
				// offline: it waits for the network, the pending post says so
				await whenOnline();
			}
			return fetch('/api/v1/posts', {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					...(as ? { [ACT_AS_HEADER]: as } : {})
				},
				body: JSON.stringify({
					content: draft.content,
					reply_to: replyTo,
					quote_of: quoteOf?.id ?? null,
					uploads,
					gif: draft.gif,
						...(draft.song ? { song: songBody(draft.song) } : {}),
						poll: draft.pollOptions
						? { options: draft.pollOptions, duration_minutes: draft.pollMinutes }
						: null,
					...(audio ? { audio } : {})
				})
			});
		};
		/** it went out: the composer's draft goes (unless something new was written meanwhile) */
		const posted = (post: Post | null) => {
			settle();
			for (const a of draft.attachments) a.release();
			// still playing in the pending post: the recording stays until the page goes
			if (voice) voice.sent(!!voice.url && isCurrent(trackOf(voice, me).note));
			if (draft.gif && gifConfig) shareGif(gifConfig, draft.gif.slug, draft.gifQuery);
			if (draftOwner) clearDraft(draftOwner.id, key, submittedAt);
			if (post) oncreated?.(post);
		};
		try {
			let res = await send(false);
			// the server let the images expire (kept for a day, or lost on a restart): upload again
			if (res.status === 410) res = await send(true);
			if (res.status === 202 && voice) {
				// a long voice note still being processed: the post is made when it's ready
				const { upload } = (await res.json()) as { upload: { id: string } };
				const entry = pending.find((p) => p.key === draft.key);
				if (entry) entry.processing = true;
				const sent = await whenAudioSent(upload.id).catch((e) => {
					// the server let go of it: posting again uploads it anew
					voice.upload(true);
					throw e;
				});
				posted(await api<Post>(`posts/${sent.id}`, { as }).catch(() => null));
				return;
			}
			if (res.ok) {
				posted(await res.json());
				return;
			} else if (
				res.status === 400 ||
				res.status === 403 ||
				res.status === 410 ||
				res.status === 429
			) {
				showError((await errorOf(res)).message);
			} else if (res.status === 413) {
				showError('Images are too big.');
			} else {
				showError('Something went wrong.');
			}
		} catch (e) {
			showError(e instanceof UploadError ? e.message : 'Something went wrong.');
		}
		settle();
		// a failed upload is dropped, it would only fail again
		const kept = draft.attachments.filter((a) => !a.failed);
		for (const a of draft.attachments) if (a.failed) a.discard();
		// a voice note is a draft again; when it can't come back now it does next time
		if (voice) voice.sending = false;
		// give back what didn't go out, unless something new was started meanwhile
		if (!destroyed && isEmpty()) {
			content = draft.content;
			attachments = kept;
			gif = draft.gif;
			gifQuery = draft.gifQuery;
			song = draft.song;
			pollOptions = draft.pollOptions;
			pollMinutes = draft.pollMinutes;
			if (voice) session.put(voice);
		} else for (const a of kept) a.discard();
	}
</script>

<!-- the send button: under the field, or beside it when docked -->
{#snippet send()}
	<Button
		type="submit"
		variant="primary"
		size="sm"
		onmousedown={keepFocus}
		class="{docked
			? 'shrink-0'
			: ''} w-10 transition-transform duration-200 ease-out hover:scale-115 hover:rotate-15 hover:bg-accent! hover:text-background!"
		aria-label="Post"
		title="Post"><SendHorizontal size={18} strokeWidth={1.8} /></Button
	>
{/snippet}

<!-- the avatar left of the field says who posts: with several profiles it opens the list of them -->
{#snippet avatar()}
	{#if profiles.length > 1}
		<div class="relative flex shrink-0">
			<button
				type="button"
				title="Posting as @{posterName}"
				aria-label="Posting as @{posterName}"
				aria-haspopup="menu"
				aria-expanded={choosing}
				onmousedown={keepFocus}
				onclick={() => (choosing = !choosing)}
				class="relative flex cursor-pointer rounded-full outline-none hover:opacity-90 focus-visible:outline-2 focus-visible:outline-accent"
				><img
					class="max-w-none rounded-full object-cover"
					src={getAvatar(me, docked ? 32 : 45)}
					alt=""
					width={docked ? 32 : 45}
					height={docked ? 32 : 45}
				/>
				<span
					class="absolute -right-0.5 -bottom-0.5 flex size-4 items-center justify-center rounded-full border border-line bg-background"
					><ChevronDown size={10} strokeWidth={2.5} /></span
				></button
			>
			{#if choosing}
				<ProfilePicker
					title="Posting as"
					profiles={profiles.map((p) => ({ ...p, current: p.username === posterName }))}
					onpick={(username) => {
						picked = username;
						choosing = false;
					}}
					onclose={() => (choosing = false)}
				/>
			{/if}
		</div>
	{:else if !docked && $user}
		<Avatar user={me} size={45} clickable={false} />
	{/if}
{/snippet}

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

{#if error}
	<div class="{docked ? 'mb-[5px]' : 'mb-5'} rounded-[5px] bg-danger p-2.5">
		<p>{error}</p>
	</div>
{/if}

<form
	bind:this={form}
	id={formId}
	class="flex flex-col {docked ? 'gap-[5px]' : alone ? 'gap-2.5' : 'mb-5 gap-2.5'}"
	onfocusin={() => (expanded = true)}
	onsubmit={(e) => {
		e.preventDefault();
		const sending = submit();
		inflight.add(sending);
		sending.finally(() => inflight.delete(sending));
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
	<!-- the draft reads like the post it becomes: the avatar on the left, everything else beside it -->
	<div class="flex items-start gap-2.5">
		{@render avatar()}
		<div class="flex min-w-0 flex-1 flex-col {docked ? 'gap-[5px]' : 'gap-2.5'}">
			<!-- docked: the send button beside the field, on its last line -->
			<div class={docked ? 'flex items-end gap-[5px]' : 'flex flex-col'}>
				<MentionInput
					bind:value={content}
					bind:element={textarea}
					maxlength={MAX_CONTENT}
					required={(attachments.length === 0 && !gif && !song && !voiceAttached) || !!pollOptions}
					placeholder={pollOptions ? 'Ask a question' : placeholder}
					placement={docked ? 'above' : 'below'}
					maxHeight={maxHeight ??
						(docked
							? // the buttons under it stay above the keyboard (--vv-height, keyboard.svelte.ts)
							  'max-h-[min(30vh,calc(var(--vv-height,100dvh)-8rem))]'
							: undefined)}
					inputClass={docked
						? 'rounded-[15px] bg-black px-2.5 py-2 outline-none'
						: 'bg-transparent py-2.5 outline-none'}
				/>
				{#if docked}
					{#if pending.length > 0}
						<span class="flex shrink-0 self-center" aria-busy="true"
							><LoadingScreen size={20} /></span
						>
					{/if}
					<span class="flex h-10 shrink-0 items-center gap-[5px]">
						<CharRing length={content.length} max={MAX_CONTENT} />
						{@render send()}
					</span>
				{/if}
			</div>
			<!-- three quick tools and the "＋" with the rest. what can't go with what's attached isn't
				shown -->
			<div class="flex items-center gap-[5px] {tools ? '' : 'hidden'}">
				{#if !compact && canImages}
					<button
						type="button"
						title="Attach images"
						aria-label="Attach images"
						onmousedown={keepFocus}
						onclick={() => fileInput?.click()}
						class="flex cursor-pointer items-center rounded-[5px] p-[5px] outline-none hover:bg-white/5 focus-visible:outline-2 focus-visible:outline-accent"
						><ImageIcon size={20} strokeWidth={1.8} /></button
					>
				{/if}
				{#if !compact && canGif}
					<button
						type="button"
						title={pickingGif ? 'Close GIFs' : 'Add a GIF'}
						aria-label={pickingGif ? 'Close GIFs' : 'Add a GIF'}
						aria-pressed={pickingGif}
						onmousedown={keepFocus}
						onclick={() => {
							pickingSong = false;
							pickingGif = !pickingGif;
						}}
						class="flex cursor-pointer items-center rounded-[5px] p-[5px] outline-none hover:bg-white/5 focus-visible:outline-2 focus-visible:outline-accent"
						><ImagePlay
							size={20}
							strokeWidth={1.8}
							class={pickingGif ? 'text-accent' : ''}
						/></button
					>
				{/if}
				{#if !compact && canVoice}
					<!-- records hands free at once (no hold: writing a post is a slower, deliberate flow) -->
					<button
						type="button"
						title="Record a voice note"
						aria-label="Record a voice note"
						onmousedown={keepFocus}
						onclick={startVoice}
						class="flex cursor-pointer items-center rounded-[5px] p-[5px] outline-none hover:bg-white/5 focus-visible:outline-2 focus-visible:outline-accent"
						><Mic size={20} strokeWidth={1.8} /></button
					>
				{/if}
				<AttachMenu
					items={menuItems}
					{keepFocus}
					label="Add to your post"
					title="Add to your post"
				/>
				{#if !docked}
					<div class="ml-auto flex items-center gap-2.5">
						<CharRing length={content.length} max={MAX_CONTENT} />
						{#if !formId}
							{@render send()}
						{/if}
					</div>
				{/if}
			</div>
			{#if session.shown || session.hint || session.micError}
				<ComposerVoice {session} {me} {keepFocus} />
			{/if}
			{#if pickingGif && gifConfig}
				<GifPicker
					config={gifConfig}
					onpick={pickGif}
					onclose={() => (pickingGif = false)}
					height={docked ? 'h-[min(18rem,35vh,calc(var(--vv-height,100dvh)*0.3))]' : undefined}
				/>
			{/if}
			{#if pickingSong && musicConfig}
					<SongPicker
						onpick={pickSong}
						onclose={() => (pickingSong = false)}
						height={docked ? 'h-[min(18rem,35vh,calc(var(--vv-height,100dvh)*0.3))]' : undefined}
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
				{#if gif}
					<AttachmentFrame
					class="size-20 overflow-hidden"
					label="Remove GIF"
					{keepFocus}
					onremove={() => (gif = null)}
				>
					<img
						class="size-full object-cover"
						src={gif.poster}
						alt={gif.title}
						referrerpolicy="no-referrer"
					/>
					<span
						class="absolute bottom-0.5 left-0.5 rounded-full bg-black/70 px-[5px] text-[0.75em] font-bold"
						>GIF</span
					>
				</AttachmentFrame>
			{/if}
			{#if attachments.length > 0}
				<div class="flex flex-wrap gap-2.5">
					{#each attachments as attachment (attachment.url)}
						<AttachmentFrame
							class="size-20 overflow-hidden"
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
			{#if pollOptions}
				<AttachmentFrame label="Remove poll" {keepFocus} onremove={() => (pollOptions = null)}>
					<div class="flex flex-col gap-2.5 p-2.5">
						<p class="pr-6 text-[0.8em] opacity-80">Poll</p>
						{#each pollOptions as option, i}
							<div class="flex items-end gap-2.5">
								<label class="flex flex-1 flex-col">
									<span class="text-[0.8em] opacity-80">Option {i + 1}</span>
									<input
										class="border-b bg-transparent p-[5px] outline-none focus:border-accent"
										bind:value={pollOptions[i]}
										maxlength={MAX_POLL_OPTION}
										placeholder={i < 2 || option ? '' : 'Optional'}
									/>
								</label>
								{#if pollOptions.length > 2}
									<button
										type="button"
										title="Remove option"
										aria-label="Remove option {i + 1}"
										onmousedown={keepFocus}
										onclick={() => removeOption(i)}
										class="flex size-6 cursor-pointer items-center justify-center rounded-full outline-none hover:bg-danger"
										><X size={14} /></button
									>
								{/if}
							</div>
						{/each}
						<div class="flex flex-wrap items-end justify-between gap-2.5">
							<label class="flex flex-col">
								<span class="text-[0.8em] opacity-80">Poll length</span>
								<select
									class="cursor-pointer border-b bg-background p-[5px] outline-none focus:border-accent"
									bind:value={pollMinutes}
								>
									{#each POLL_DURATIONS as [minutes, label]}
										<option value={minutes}>{label}</option>
									{/each}
								</select>
							</label>
							{#if pollOptions.length < MAX_POLL_OPTIONS}
								<Button size="sm" onmousedown={keepFocus} onclick={addOption}>Add option</Button>
							{/if}
						</div>
					</div>
				</AttachmentFrame>
			{/if}
			{#if quoteOf}
				<QuoteCard quote={quoteOf} link={false} />
			{/if}
		</div>
	</div>
	{#if !docked && !alone}
		<!-- divides the composer from the posts below: thin and rounded -->
		<!-- prettier-ignore -->
		<div class="-mx-5 mt-2.5 h-px scale-y-50 rounded-full bg-foreground/60"></div>
	{/if}
</form>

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

<!-- docked, the bar only shows the loading mark: the reply shows up in the list once it lands -->
{#each docked ? [] : pending as draft (draft.key)}
	<!-- on its way: dimmed, with the loading mark, until the real post replaces it -->
	<div class="mb-5 flex gap-2.5 opacity-70" aria-busy="true">
		{#if $user}
			<Avatar user={me} size={45} clickable={false} />
		{/if}
		<div class="flex min-w-0 flex-1 flex-col gap-2.5">
			<div class="flex items-center justify-between gap-2.5">
				<p class="truncate">
					<span class="font-bold">{me.name}</span>
					<span class="opacity-80">@{me.username}</span>
				</p>
				<LoadingScreen size={20} />
			</div>
			{#if draft.content.trim()}
				<p class="wrap-anywhere whitespace-pre-wrap">{draft.content.trim()}</p>
			{/if}
			{#if draft.pollOptions}
				<div class="flex flex-col gap-[5px]">
					{#each draft.pollOptions as option}
						<p class="rounded-[5px] border border-line p-[5px] text-[0.9em]">{option}</p>
					{/each}
				</div>
			{/if}
			{#if draft.voice}
				<div class="flex items-center gap-2.5">
					<div class="min-w-0 flex-1">
						<VoiceNotePlayer track={trackOf(draft.voice, me)} />
					</div>
					{#if !draft.voice.id}
						<UploadProgress progress={draft.voice.progress} size={24} label="voice note" />
					{/if}
				</div>
				{#if connection.state === 'offline'}
					<p class="text-[0.85em] text-muted">Waiting for the connection…</p>
				{:else if draft.processing}
					<p class="text-[0.85em] text-muted">Processing the voice note…</p>
				{/if}
			{/if}
			{#if draft.song}
					<SongCard song={draft.song} link={false} />
				{/if}
				{#if draft.gif}
					<img
					class="size-20 rounded-[5px] border border-line object-cover"
					src={draft.gif.poster}
					alt={draft.gif.title}
					referrerpolicy="no-referrer"
				/>
			{/if}
			{#if draft.attachments.length > 0}
				<div class="flex flex-wrap gap-2.5">
					{#each draft.attachments as attachment (attachment.url)}
						<div class="relative size-20 overflow-hidden rounded-[5px] border border-line">
							<img class="size-full object-cover" src={attachment.url} alt="" />
							{#if !attachment.id}
								<div class="absolute inset-0 flex items-center justify-center bg-black/50">
									<UploadProgress progress={attachment.progress} />
								</div>
							{/if}
						</div>
					{/each}
				</div>
			{/if}
		</div>
	</div>
{/each}
