<script lang="ts">
	import X from '@lucide/svelte/icons/x';
	import Pin from '@lucide/svelte/icons/pin';
	import Repeat from '@lucide/svelte/icons/repeat';
	import Heart from '@lucide/svelte/icons/heart';
	import MessageCircle from '@lucide/svelte/icons/message-circle';
	import Forward from '@lucide/svelte/icons/forward';
	import LinkIcon from '@lucide/svelte/icons/link';
	import ImageIcon from '@lucide/svelte/icons/image';
	import Share from '@lucide/svelte/icons/share';
	import Trash from '@lucide/svelte/icons/trash';
	import Flag from '@lucide/svelte/icons/flag';
	import Button from '#lib/components/Button.svelte';
	import { user, isMobile } from '#lib/store.js';
	import type { Post } from '#lib/types.js';
	import { reservedStyle, sizeOf } from '#lib/imageSizes.js';
	import Posts from './Posts.svelte';
	import { page } from '$app/state';
	import { goto, invalidate } from '$app/navigation';
	import { afterPageChange, goBack, overlayEntry } from '#lib/history.svelte.js';
	import {
		ACT_AS_HEADER,
		api,
		allPages,
		ApiError,
		errorOf,
		messageOf,
		type Page
	} from '#lib/api.js';
	import { actingAs, myProfiles, withAs } from '#lib/actingAs.svelte.js';
	import ProfilePicker from './ProfilePicker.svelte';
	import Likes from './Likes.svelte';
	import Avatar from './Avatar.svelte';
	import LocalTime from './LocalTime.svelte';
	import PostComposer from './PostComposer.svelte';
	import QuoteCard from './QuoteCard.svelte';
	import LinkPreviewCard from './LinkPreviewCard.svelte';
	import PollCard from './PollCard.svelte';
	import GifMedia from './GifMedia.svelte';
	import VoiceNotePlayer from './VoiceNotePlayer.svelte';
	import SongCard from './SongCard.svelte';
	import { onMount } from 'svelte';
	import { onRealtime } from '#lib/realtime.js';
	import { seePost } from '#lib/seen.js';
	import { isRatio, ratioPercent, unwrapMarkdownImages } from '#lib/utils.js';
	import { hashtagHref } from '#lib/hashtags.js';
	import { richText } from '#lib/richText.js';
	import { openImage } from '#lib/imageViewer.svelte.js';
	import { profileHover } from '#lib/profileCard.svelte.js';
	import { modal } from '#lib/modal.js';
	import { openShare, postUrl } from '#lib/share.svelte.js';
	import { openShareImage } from '#lib/shareImage.svelte.js';
	import { openReport } from '#lib/report.svelte.js';
	import { visibleBottom } from '#lib/keyboard.svelte.js';

	type Props = {
		post: Post;
		loadReplies?: boolean;
		showReplyTo?: boolean;
		isPostOpen?: boolean;
		showThread?: boolean;
		/** a parent above an open reply: a line runs from its avatar down to the next post's */
		threadDown?: boolean;
		/** shown at the top of its author's profile, or of the home timeline */
		pinned?: boolean;
		/** the text of the pinned marker */
		pinnedLabel?: string;
		onpostdeleted?: (id: number) => void;
	};

	let {
		post,
		loadReplies = false,
		showReplyTo = false,
		isPostOpen = false,
		showThread = false,
		threadDown = false,
		pinned = false,
		pinnedLabel = 'Pinned',
		onpostdeleted
	}: Props = $props();

	const dialogClass =
		'fixed top-0 left-0 z-999 m-0 h-full w-screen border-none bg-background/20 p-0 text-foreground backdrop-blur-[2px]';
	const dialogContentClass =
		'flex w-[calc(85%+2px)] max-w-[392px] flex-col gap-2.5 rounded-md border border-accent bg-background/80 p-5';
	// which list of users is open
	let showing: 'likes' | 'regiorgs' | 'quotes' | null = $state(null);
	let isModalOpen = $state(false);
	let popup: HTMLDivElement | undefined = $state();
	let toast = $state('Link copied!');
	// the regiorg button opens a menu: regiorg (or undo it) and quote
	let menuOpen = $state(false);
	// the menu opens upwards when there is no room for it below the button
	let menuUp = $state(false);
	let menu: HTMLDivElement | undefined = $state();
	// the share button opens a menu too: send via message, copy link, the system share sheet
	let shareOpen = $state(false);
	let shareUp = $state(false);
	let shareMenu: HTMLDivElement | undefined = $state();
	let shareButton: HTMLButtonElement | undefined = $state();
	// the system share sheet, where there is one (mostly phones)
	let canNativeShare = $state(false);
	let quoting = $state(false);
	let regiorgBusy = false;

	// the profile whose state (liked, regiorged) and actions the page shows: the context profile
	// of the page (?as=) or else the one in use. null: the profile in use acts, no header
	const contextName = $derived(actingAs()?.username ?? null);
	const me = $derived(contextName ?? $user?.username);
	// with several profiles, a like or regiorgio can be made as any of them
	const profiles = $derived(myProfiles());
	const multi = $derived(!!$user && profiles.length > 1);
	type Viewer = { username: string; liked: boolean; regiorged: boolean };
	let asPicker: 'like' | 'regiorg' | null = $state(null);
	let viewers: Viewer[] | null = $state(null);

	const actHeaders = (as: string | null) => ({
		'Content-Type': 'application/json',
		...(as ? { [ACT_AS_HEADER]: as } : {})
	});

	// writable derived: follow the post, overwritten by the buttons and realtime counts
	let liked = $derived(post.liked ?? false);
	let likes = $derived(post.likes);
	let regiorged = $derived(post.regiorged ?? false);
	let regiorgs = $derived(post.regiorgs ?? 0);
	let quotes = $derived(post.quotes ?? 0);
	// the quoted post, marked deleted when it goes away under the viewer
	let quote = $derived(post.quote ?? null);
	// a post on this instance linked in the content, embedded like a quote
	let linkedPost = $derived(post.linked_post ?? null);
	// the attached song, or the Deezer track the text links to (shown instead of a link preview)
	let song = $derived(post.song ?? (post.poll ? null : post.link_song ?? null));
	let repliesCount = $derived(post.replies_count);
	// the parent's likes decide whether this reply ratios it
	let parentLikes = $derived(post.reply_to?.likes ?? 0);

	// images linked with markdown syntax show as plain links, never loaded (unwrapMarkdownImages)
	const contentPieces = $derived(
		richText(unwrapMarkdownImages(post.content).trim(), { hashtags: true })
	);
	const gallery = $derived(post.images ?? []);

	const ratioPost = $derived({
		likes,
		user: post.user,
		reply_to: post.reply_to && { ...post.reply_to, likes: parentLikes }
	});
	const ratio = $derived(isRatio(ratioPost));
	const percent = $derived(ratioPercent(ratioPost));

	// the notifications about a post are read as soon as it is actually on screen
	let postElement: HTMLDivElement | undefined = $state();
	let onScreen = $state(false);
	let visibilityState: Document['visibilityState'] | undefined = $state();
	$effect(() => {
		if ($user && onScreen && visibilityState === 'visible' && post.user.username !== $user.username)
			seePost(post.id);
	});

	onMount(() => {
		if (!$user || !postElement) return;
		// below the fixed header, and past the very bottom edge of the screen
		const observer = new IntersectionObserver(([entry]) => (onScreen = entry.isIntersecting), {
			rootMargin: '-80px 0px -10% 0px'
		});
		observer.observe(postElement);
		return () => observer.disconnect();
	});

	onMount(() => {
		const offCounts = onRealtime('counts', (c) => {
			if (post.reply_to && c.id === post.reply_to.id && c.likes !== undefined)
				parentLikes = c.likes;
			if (c.id !== post.id) return;
			if (c.likes !== undefined) likes = c.likes;
			if (c.replies_count !== undefined) repliesCount = c.replies_count;
			if (c.regiorgs !== undefined) regiorgs = c.regiorgs;
			if (c.quotes !== undefined) quotes = c.quotes;
		});
		const offDeleted = onRealtime('post_deleted', ({ id }) => {
			if (quote && !('deleted' in quote) && quote.id === id) quote = { deleted: true };
			if (linkedPost?.id === id) linkedPost = null;
			// the open post vanished under the viewer
			if (id === post.id && isPostOpen) goBack();
		});
		return () => {
			offCounts();
			offDeleted();
		};
	});

	// fetched once per post: realtime reply counts don't refetch the thread
	const repliesPromise = $derived(
		loadReplies && post.replies_count > 0 ? fetchReplies(post.id) : null
	);

	async function fetchReplies(id: number): Promise<Post[]> {
		return allPages((cursor) =>
			api<Page<Post>>(`posts/${id}/replies?limit=200${cursor ? `&cursor=${cursor}` : ''}`)
		);
	}

	async function deletePost() {
		isModalOpen = false;
		try {
			await api(`posts/${post.id}`, { method: 'DELETE' });
		} catch (e) {
			// staff can try to delete any post, the server refuses the ones they can't (a missing one is gone anyway)
			if (!(e instanceof ApiError && e.status === 404)) return alert(messageOf(e));
		}
		// back to where the post was opened from, so back doesn't lead to the deleted post again
		if (isPostOpen) return await goBack();
		onpostdeleted?.(post.id);
	}

	// own top-level posts can be pinned from the profile
	let isPinned = $derived(post.pinned ?? false);
	// only from the profile, where the pinned state is shown
	const canPin = $derived(
		!!$user && me === post.user.username && !post.reply_to && page.route.id === '/@[username]'
	);

	async function togglePin() {
		try {
			isPinned = (
				await api<{ pinned: boolean }>(`posts/${post.id}/pin`, {
					method: isPinned ? 'DELETE' : 'PUT'
				})
			).pinned;
		} catch (e) {
			return alert(messageOf(e, 'Could not pin'));
		}
		showToast(isPinned ? 'Pinned to your profile!' : 'Unpinned!');
		await invalidate('app:posts');
	}

	// staff pin top-level posts to the home timeline for everyone, from the home page
	let isTimelinePinned = $derived(post.timeline_pinned ?? false);
	const canTimelinePin = $derived(
		!!$user && page.data.role !== 'user' && !post.reply_to && page.route.id === '/'
	);

	async function toggleTimelinePin() {
		try {
			isTimelinePinned = (
				await api<{ pinned: boolean }>(`posts/${post.id}/timeline-pin`, {
					method: isTimelinePinned ? 'DELETE' : 'PUT'
				})
			).pinned;
		} catch (e) {
			return alert(messageOf(e, 'Could not pin'));
		}
		showToast(isTimelinePinned ? 'Pinned to the timeline for everyone!' : 'Unpinned!');
		await invalidate('app:posts');
	}

	// bumped on every like, to replay the like button's pop
	let likePop = $state(0);
	// only the latest like request's answer counts, older ones may arrive after it
	let likeSeq = 0;

	/**
	 * Likes or unlikes as `as` (a profile of the account, null: the profile in use). The state shown
	 * is the context profile's: for any other profile only the count follows.
	 */
	async function setLike(target: boolean, as: string | null = contextName) {
		if (!$user) return goto('/login');
		const shown = as === contextName;
		if (shown && target === liked) return;
		// optimistic: the heart and count change right away, and go back if it fails
		const before = { liked, likes };
		if (shown) {
			liked = target;
			likes = Math.max(0, likes + (target ? 1 : -1));
			if (target) likePop++;
		}
		const seq = ++likeSeq;
		try {
			// the wanted state, not a toggle: repeated taps can't flip it the wrong way
			const res = await fetch(`/api/v1/posts/${post.id}/like`, {
				method: target ? 'PUT' : 'DELETE',
				headers: actHeaders(as)
			});
			if (seq !== likeSeq) return;
			if (res.ok) {
				const data = await res.json();
				if (shown) liked = data.liked;
				// absolute count, so it doesn't double up with the realtime `counts` event
				likes = data.likes;
			} else {
				if (shown) ({ liked, likes } = before);
				else showToast((await errorOf(res)).message || 'Could not like');
			}
		} catch {
			if (seq === likeSeq && shown) ({ liked, likes } = before);
		}
	}

	// double tap a post to like it, on touch screens. a single tap still opens the post (or the
	// image), just after the double tap window has passed. a mouse keeps its instant clicks and
	// double click selecting text
	const DOUBLE_TAP_MS = 280;
	// how far apart, in px, the two taps can land
	const DOUBLE_TAP_SLOP = 40;
	let tapPointer = 'mouse';
	let lastTap: { t: number; x: number; y: number } | null = null;
	let pendingTap: ReturnType<typeof setTimeout> | undefined;
	// the hearts that burst where the post was double tapped
	let hearts: { id: number; x: number; y: number; tilt: number }[] = $state([]);
	let heartId = 0;
	// right after a tap the post can't be selected, so the browser doesn't turn the second tap
	// of a double tap into a word selection. long pressing to select works as usual otherwise
	let armed = $state(false);
	let disarm: ReturnType<typeof setTimeout> | undefined;

	const canDoubleTap = () => !!$user && tapPointer !== 'mouse';

	function tap(e: MouseEvent, single: () => void) {
		const now = performance.now();
		const isDouble =
			!!lastTap &&
			now - lastTap.t < DOUBLE_TAP_MS &&
			Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < DOUBLE_TAP_SLOP;
		// a third quick tap is another double tap: more hearts, never a navigation
		lastTap = { t: now, x: e.clientX, y: e.clientY };
		clearTimeout(pendingTap);
		pendingTap = undefined;
		armed = true;
		clearTimeout(disarm);
		// a little longer than the window, so a slow second tap doesn't select either
		disarm = setTimeout(() => (armed = false), DOUBLE_TAP_MS + 150);
		if (isDouble) return doubleTapLike(e);
		pendingTap = setTimeout(() => {
			pendingTap = undefined;
			lastTap = null;
			single();
		}, DOUBLE_TAP_MS);
	}

	function doubleTapLike(e: MouseEvent) {
		if (postElement) {
			const rect = postElement.getBoundingClientRect();
			hearts.push({
				id: ++heartId,
				x: e.clientX - rect.left,
				y: e.clientY - rect.top,
				tilt: Math.random() * 30 - 15
			});
		}
		// a double tap only ever likes, like everywhere else
		if (!liked) {
			navigator.vibrate?.(12);
			setLike(true);
		}
	}

	function openPost() {
		const href = `/@${post.user.username}/${post.id}`;
		// already on it: navigating again would only pile a copy onto the history
		if (isPostOpen || decodeURIComponent(page.url.pathname).toLowerCase() === href.toLowerCase())
			return;
		goto(withAs(href));
	}

	onMount(() => () => {
		clearTimeout(pendingTap);
		clearTimeout(disarm);
	});

	/** Regiorgs (or undoes it) as `as`; like setLike, the button shows the context profile's. */
	async function setRegiorg(target: boolean, as: string | null = contextName) {
		menuOpen = false;
		if (regiorgBusy) return;
		regiorgBusy = true;
		const shown = as === contextName;
		// optimistic: the button and count change right away, and go back if it fails
		const before = { regiorged, regiorgs };
		if (shown) {
			regiorged = target;
			regiorgs = Math.max(0, before.regiorgs + (target ? 1 : -1));
		}
		try {
			const res = await fetch(`/api/v1/posts/${post.id}/regiorg`, {
				method: target ? 'PUT' : 'DELETE',
				headers: actHeaders(as)
			});
			if (res.ok) {
				const data = await res.json();
				if (shown) regiorged = data.regiorged;
				// absolute count, like for likes
				regiorgs = data.regiorgs;
			} else {
				if (shown) ({ regiorged, regiorgs } = before);
				if (res.status !== 401) alert((await errorOf(res)).message || 'Could not regiorgio');
			}
		} catch {
			if (shown) ({ regiorged, regiorgs } = before);
		} finally {
			regiorgBusy = false;
		}
	}

	// ---- like / regiorgio as another of your profiles: a list of the account's profiles with what
	// each already did (GET /posts/:id/viewers), opened by a right click or a long press
	async function showAsPicker(kind: 'like' | 'regiorg') {
		if (!multi || asPicker === kind) return;
		menuOpen = false;
		asPicker = kind;
		viewers = null;
		try {
			const res = await api<{ items: Viewer[] }>(`posts/${post.id}/viewers`, { as: null });
			if (asPicker === kind) viewers = res.items;
		} catch (e) {
			if (asPicker !== kind) return;
			asPicker = null;
			showToast(messageOf(e, 'Could not load your profiles'));
		}
	}

	const asEntries = $derived(
		profiles.map((p) => {
			const v = viewers?.find((x) => x.username === p.username);
			const done = asPicker === 'like' ? v?.liked : v?.regiorged;
			return {
				...p,
				current: p.username === me,
				note: done ? (asPicker === 'like' ? 'Liked' : 'Regiorged') : undefined
			};
		})
	);

	function pickAs(username: string) {
		const kind = asPicker;
		const v = viewers?.find((x) => x.username === username);
		asPicker = null;
		if (!kind || !v) return;
		// the profile in use acts without a header
		const as = username === $user?.username ? null : username;
		if (kind === 'like') setLike(!v.liked, as);
		else setRegiorg(!v.regiorged, as);
	}

	// a long press on touch screens (and the right click or long press browsers turn into a
	// contextmenu event) opens the list; the tap that ends a long press must not also toggle
	const LONG_PRESS_MS = 500;
	const LONG_PRESS_SLOP = 10;
	let pressTimer: ReturnType<typeof setTimeout> | undefined;
	let pressFrom: { x: number; y: number } | null = null;
	let longPressed = false;

	function pressStart(e: PointerEvent, kind: 'like' | 'regiorg') {
		if (!multi || e.pointerType === 'mouse') return;
		longPressed = false;
		pressFrom = { x: e.clientX, y: e.clientY };
		clearTimeout(pressTimer);
		pressTimer = setTimeout(() => {
			longPressed = true;
			navigator.vibrate?.(12);
			showAsPicker(kind);
		}, LONG_PRESS_MS);
	}

	function pressMove(e: PointerEvent) {
		if (pressFrom && Math.hypot(e.clientX - pressFrom.x, e.clientY - pressFrom.y) > LONG_PRESS_SLOP)
			clearTimeout(pressTimer);
	}

	function pressEnd() {
		clearTimeout(pressTimer);
		pressFrom = null;
		// the click that follows the release
		if (longPressed) setTimeout(() => (longPressed = false), 400);
	}

	function contextMenu(e: MouseEvent, kind: 'like' | 'regiorg') {
		if (!multi) return;
		e.preventDefault();
		e.stopPropagation();
		longPressed = true;
		showAsPicker(kind);
	}

	/** false for the click that ends a long press */
	function pressClicked() {
		const swallow = longPressed;
		longPressed = false;
		return !swallow;
	}

	onMount(() => () => clearTimeout(pressTimer));

	function openRegiorgMenu() {
		if (!$user) return goto('/login');
		if (!menuOpen && menu) {
			// about the menu's height, plus room for mobile browser bars
			menuUp = menu.getBoundingClientRect().bottom + 120 > visibleBottom();
		}
		menuOpen = !menuOpen;
	}

	function startQuote() {
		menuOpen = false;
		quoting = true;
	}

	// moving from one post page to another reuses this component with the new post: whatever
	// was open belonged to the old one
	afterPageChange(() => {
		showing = null;
		isModalOpen = false;
		menuOpen = false;
		shareOpen = false;
		quoting = false;
		asPicker = null;
	});

	// back closes the dialogs
	overlayEntry(
		'post-dialog',
		() => isModalOpen,
		() => (isModalOpen = false)
	);
	overlayEntry(
		'post-likes',
		() => showing !== null,
		() => (showing = null)
	);

	// what the quote composer shows of this post
	const asQuoted = $derived({
		id: post.id,
		user: post.user,
		content: post.content,
		images: post.images ?? [],
		gif: post.gif ?? null,
		audio: post.audio ?? null,
		song: post.song ?? null,
		created_at: post.created_at,
		is_quote: !!post.quote
	});

	// the menu closes on a click elsewhere or Escape
	$effect(() => {
		if (!menuOpen) return;
		const onPointer = (e: PointerEvent) => {
			if (menu && !menu.contains(e.target as Node)) menuOpen = false;
		};
		const onKey = (e: KeyboardEvent) => {
			if (e.key === 'Escape') menuOpen = false;
		};
		document.addEventListener('pointerdown', onPointer, true);
		document.addEventListener('keydown', onKey);
		return () => {
			document.removeEventListener('pointerdown', onPointer, true);
			document.removeEventListener('keydown', onKey);
		};
	});

	// the tabs of the regiorgs dialog
	const listTabs = $derived([
		['regiorgs', 'Regiorgios', regiorgs],
		['quotes', 'Quotes', quotes]
	] as const);

	function onQuoted() {
		quoting = false;
		showToast('Quote posted!');
	}

	const url = () => postUrl({ id: post.id, username: post.user.username });

	function toggleShareMenu() {
		if (!shareOpen && shareMenu) {
			// about the menu's height, plus room for mobile browser bars
			shareUp = shareMenu.getBoundingClientRect().bottom + 220 > visibleBottom();
			canNativeShare = typeof navigator.share === 'function';
		}
		shareOpen = !shareOpen;
	}

	function closeShareMenu() {
		shareOpen = false;
		shareButton?.focus();
	}

	function sendViaMessage() {
		// the picker gives focus back to whatever had it, the menu item is about to go
		closeShareMenu();
		openShare({ id: post.id, username: post.user.username, notify: showToast });
	}

	function shareAsImage() {
		closeShareMenu();
		openShareImage({ id: post.id, username: post.user.username, notify: showToast });
	}

	async function copyLink() {
		shareOpen = false;
		try {
			await navigator.clipboard.writeText(url());
			showToast('Link copied!');
		} catch {
			// the clipboard api needs a secure origin, the old way works without one
			const field = document.createElement('textarea');
			field.value = url();
			field.style.position = 'fixed';
			field.style.opacity = '0';
			document.body.append(field);
			field.select();
			const ok = document.execCommand('copy');
			field.remove();
			showToast(ok ? 'Link copied!' : 'Could not copy the link');
		}
	}

	async function nativeShare() {
		shareOpen = false;
		try {
			await navigator.share({ url: url() });
		} catch {
			// cancelled
		}
	}

	// the share menu closes on a click elsewhere, Escape or Tab, and arrows move between its items
	$effect(() => {
		if (!shareOpen) return;
		const items = () => [...(shareMenu?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
		// focus moves into the menu so it can be used from the keyboard and screen readers
		queueMicrotask(() => items()[0]?.focus());
		const onPointer = (e: PointerEvent) => {
			if (shareMenu && !shareMenu.contains(e.target as Node)) shareOpen = false;
		};
		const onKey = (e: KeyboardEvent) => {
			if (e.key === 'Escape') {
				e.preventDefault();
				closeShareMenu();
			} else if (e.key === 'Tab') {
				shareOpen = false;
			} else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
				e.preventDefault();
				const list = items();
				const i = list.indexOf(document.activeElement as HTMLElement);
				const next = e.key === 'ArrowDown' ? i + 1 : i - 1;
				list[(next + list.length) % list.length]?.focus();
			}
		};
		document.addEventListener('pointerdown', onPointer, true);
		document.addEventListener('keydown', onKey);
		return () => {
			document.removeEventListener('pointerdown', onPointer, true);
			document.removeEventListener('keydown', onKey);
		};
	});

	const shareItemClass =
		'flex min-h-11 w-full cursor-pointer items-center gap-2.5 rounded-[5px] px-2.5 py-[5px] text-left text-inherit outline-none hover:bg-white/5 hover:no-underline focus-visible:bg-white/5 sm:min-h-9';

	function showToast(message: string) {
		if (!popup) return;
		const el = popup;
		toast = message;
		el.style.top = '90px';
		el.style.visibility = 'visible';
		setTimeout(() => {
			el.style.top = '-100px';
			el.style.visibility = 'hidden';
		}, 1500);
	}

	const stop = (e: Event) => e.stopPropagation();
</script>

<svelte:document bind:visibilityState />

<div
	class="invisible fixed top-[-100px] left-1/2 z-999 w-[calc(80%+42px)] max-w-[442px] -translate-x-1/2 rounded-[5px] border border-accent bg-black/10 p-5 text-center backdrop-blur-[2px] transition-all duration-400 ease-[cubic-bezier(0.86,0,0.07,1)]"
	bind:this={popup}
>
	<p>{toast}</p>
</div>

<dialog
	class={dialogClass}
	open={isModalOpen}
	aria-modal="true"
	use:modal={{ open: isModalOpen, onclose: () => (isModalOpen = false) }}
>
	<div class="flex h-full items-center justify-center">
		<div class={dialogContentClass} data-modal-panel>
			<p>
				Are you sure you want to delete this post{$user && me !== post.user.username
					? ' as a moderator'
					: ''}?
			</p>
			<div class="flex gap-2.5">
				<Button
					class="w-full"
					onclick={(e) => {
						e.stopPropagation();
						deletePost();
					}}>Yes</Button
				>
				<Button
					variant="danger"
					class="w-full"
					onclick={(e) => {
						e.stopPropagation();
						isModalOpen = false;
					}}>No</Button
				>
			</div>
		</div>
	</div>
</dialog>
<dialog
	class={dialogClass}
	open={showing !== null}
	aria-modal="true"
	use:modal={{ open: showing !== null, onclose: () => (showing = null) }}
>
	{#if showing}<!--  we don't want to render the component until the dialog is open -->
		<div class="flex h-full items-center justify-center">
			<div class={dialogContentClass} data-modal-panel>
				<div class="flex items-center justify-between">
					{#if showing === 'likes'}
						<h3>Users who liked</h3>
					{:else}
						<nav class="flex gap-5">
							{#each listTabs as [kind, label, count]}
								<button
									class="cursor-pointer border-b-2 pb-[5px] font-bold outline-none {showing === kind
										? 'border-accent'
										: 'border-transparent opacity-60 hover:opacity-100'}"
									aria-current={showing === kind ? 'page' : undefined}
									onclick={(e) => {
										e.stopPropagation();
										showing = kind;
									}}>{label} <span class="font-medium text-muted">{count}</span></button
								>
							{/each}
						</nav>
					{/if}
					<button
						class="flex cursor-pointer outline-none"
						aria-label="Close"
						onclick={(e) => {
							e.stopPropagation();
							showing = null;
						}}
					>
						<X size={26} class="text-danger" />
					</button>
				</div>
				<div class="max-h-[calc(var(--fh)-160px)] overflow-auto">
					{#key showing}
						<Likes postId={post.id} kind={showing} />
					{/key}
				</div>
			</div>
		</div>
	{/if}
</dialog>
{#if quoting}
	<dialog
		class={dialogClass}
		open
		aria-modal="true"
		use:modal={{ open: true, onclose: () => (quoting = false) }}
	>
		<div class="flex h-full items-center justify-center">
			<div
				data-modal-panel
				class="flex w-[calc(100%-40px)] max-w-[560px] flex-col gap-2.5 rounded-md border border-accent bg-background/80 p-5"
			>
				<div class="flex items-center justify-between">
					<h3>Quote @{post.user.username}</h3>
					<button
						class="flex cursor-pointer outline-none"
						aria-label="Close"
						onclick={() => (quoting = false)}
					>
						<X size={26} class="text-danger" />
					</button>
				</div>
				<PostComposer
					autofocus
					quoteOf={asQuoted}
					placeholder="Add a comment"
					oncreated={onQuoted}
				/>
			</div>
		</div>
	</dialog>
{/if}
<div class="flex flex-col gap-2.5">
	<div class="flex flex-col gap-2.5">
		{#if pinned}
			<p class="ml-0.75 flex items-center gap-[5px] text-[0.85em] text-muted">
				<Pin size={14} class="text-muted" />
				{pinnedLabel}
			</p>
		{/if}
		{#if post.regiorged_by}
			<a
				class="ml-0.75 flex items-center gap-[5px] text-[0.85em] text-muted"
				href={withAs('/@' + post.regiorged_by.username)}
			>
				<Repeat size={14} class="text-muted" />
				{post.regiorged_by.username === $user?.username ? 'You' : post.regiorged_by.name}
				{#if post.regiorged_by.others}
					and {post.regiorged_by.others}
					{post.regiorged_by.others === 1 ? 'other' : 'others'}
				{/if}
				regiorged
			</a>
		{/if}
		{#if post.reply_to && (showReplyTo || post.regiorged_by)}
			<a class="ml-0.75" href={withAs('/@' + post.reply_to.username + '/' + post.reply_to.id)}
				>Replying to @{post.reply_to.username}</a
			>
		{/if}
		<div
			bind:this={postElement}
			class="group/post relative flex cursor-pointer touch-manipulation gap-2.5 rounded-[5px] p-2.5 [-webkit-tap-highlight-color:transparent] {armed
				? 'select-none [-webkit-touch-callout:none]'
				: ''} {showThread
				? 'before:absolute before:top-[27.5px] before:-left-5 before:block before:h-1.5 before:w-[21px] before:rounded-bl-[10px] before:border-b before:border-l before:border-accent'
				: ''} {!isPostOpen && !$isMobile ? 'hover:bg-white/5' : ''}"
			tabindex="0"
			role="button"
			aria-pressed="false"
			onkeypress={openPost}
			onpointerdown={(e) => (tapPointer = e.pointerType)}
			onclick={(e) => {
				// links inside the post (the quoted post, mentions…) go where they point, and the
				// poll votes
				if ((e.target as Element).closest('a, [data-poll]')) return;
				// allow dragging to select text, checked when the tap lands: the second tap of a
				// double tap may select a word
				const selecting = () => getSelection()?.type === 'Range';
				if (!canDoubleTap()) {
					if (!selecting()) openPost();
					return;
				}
				if (selecting() && !pendingTap) return;
				tap(e, () => {
					if (!selecting()) openPost();
				});
			}}
		>
			{#if threadDown}
				<!-- from 5px under the avatar (10px padding + 45px) to 5px into the next post, whose
					avatar starts 10px down: centred under the avatar -->
				<!-- prettier-ignore -->
				<span aria-hidden="true" class="pointer-events-none absolute top-[60px] -bottom-[5px] left-[31.5px] w-0.5 bg-line"></span>
			{/if}
			{#each hearts as heart (heart.id)}
				<span
					class="double-tap-heart pointer-events-none absolute z-10 flex size-20 text-danger"
					style="left: {heart.x}px; top: {heart.y}px; --tilt: {heart.tilt}deg"
					aria-hidden="true"
					onanimationend={() => (hearts = hearts.filter((h) => h.id !== heart.id))}
					><Heart class="size-full fill-current" strokeWidth={1.5} /></span
				>
			{/each}
			<div class="flex self-start" use:profileHover={post.user.username}>
				<a class="flex" href={withAs('/@' + post.user.username)}>
					<Avatar size={45} user={post.user} clickable={false} />
				</a>
			</div>
			<div class="flex min-w-0 flex-1 flex-col gap-0.75">
				<div class="flex flex-wrap items-center justify-between gap-[5px]">
					<!-- a long name or username (no spaces to wrap at) breaks instead of widening the
						page, which on phones also pulls the fixed bottom bar out of place -->
					<p class="min-w-0 font-extrabold wrap-anywhere">
						<a
							class="text-inherit"
							href={withAs('/@' + post.user.username)}
							use:profileHover={post.user.username}
							>{post.user.name}
							<span class="font-medium opacity-80">@{post.user.username}</span></a
						>
						{#if post.user.bot}
							<span
								class="ml-1 rounded-full border border-accent px-2 align-middle text-[0.75em] font-medium text-accent"
								>bot</span
							>
						{/if}
					</p>
					<LocalTime class="text-[0.8rem] opacity-70" date={post.created_at} />
				</div>
				<div class="flex flex-col gap-2.5">
					{#if contentPieces.length > 0}
						<!-- pre-line: the post's line breaks show, runs of spaces still collapse -->
						<p class="cursor-text wrap-anywhere whitespace-pre-line">
							{#each contentPieces as piece}{#if piece.type === 'link'}<a
										onclick={stop}
										href={piece.url}
										target="_blank"
										rel="noopener noreferrer nofollow">{piece.url}</a
									>{:else if piece.type === 'hashtag'}<a
										onclick={stop}
										href={withAs(hashtagHref(piece.tag))}>#{piece.tag}</a
									>{:else if piece.type === 'mention'}<a
										onclick={stop}
										href={withAs(`/@${piece.username.toLowerCase()}`)}
										use:profileHover={piece.username.toLowerCase()}>@{piece.username}</a
									>{:else}{piece.text}{/if}{/each}
						</p>
					{/if}
					{#if post.poll}
						<PollCard postId={post.id} poll={post.poll} />
					{/if}
					{#if gallery.length > 0}
						<div class="grid gap-1.5 {gallery.length > 1 ? 'grid-cols-2' : ''}">
							{#each gallery as image, i}
								<!-- in a list a photo is part of the post and opens it; the viewer is for the
									open post -->
								<svelte:element
									this={isPostOpen ? 'button' : 'div'}
									type={isPostOpen ? 'button' : undefined}
									role={isPostOpen ? undefined : 'presentation'}
									class="flex justify-center overflow-hidden rounded-[5px] bg-black/40 outline-none {isPostOpen
										? 'cursor-zoom-in'
										: ''}"
									aria-label={isPostOpen ? 'Open image' : undefined}
									onclick={(e: MouseEvent) => {
										if (!isPostOpen) return;
										e.stopPropagation();
										// photos are where a double tap is most expected
										if (canDoubleTap()) tap(e, () => openImage(gallery, i));
										else openImage(gallery, i);
									}}
								>
									<img
										class={gallery.length > 1
											? 'aspect-square w-full object-cover'
											: 'max-h-[500px] max-w-full object-contain'}
										style={gallery.length > 1
											? undefined
											: reservedStyle(sizeOf(post.image_sizes, i), '100%', 500)}
										src={image}
										alt=""
										referrerpolicy="no-referrer"
										loading="lazy"
									/>
								</svelte:element>
							{/each}
						</div>
					{/if}
					{#if post.audio}
						<!-- plays in place: a tap on it never opens the post -->
						<VoiceNotePlayer
							track={{
								note: post.audio,
								sender: post.user,
								href: `/@${post.user.username}/${post.id}`,
								caption: post.content
							}}
						/>
					{/if}
					{#if post.gif}
						<!-- like a photo: in a list it opens the post, the open post plays and pauses it -->
						<GifMedia gif={post.gif} toggleable={isPostOpen} />
					{/if}
					{#if song}
						<!-- the card opens the song on Deezer, its button plays the preview in place. A Deezer
							link in the text is the song too, instead of a link preview -->
						<SongCard {song} href={`/@${post.user.username}/${post.id}`} />
					{/if}
					{#if quote}
						<QuoteCard {quote} />
					{:else if linkedPost}
						<QuoteCard quote={linkedPost} />
					{:else if post.link_preview && !post.poll && !song}
						<LinkPreviewCard
							preview={post.link_preview}
							showImage={gallery.length === 0 && !post.gif}
						/>
					{/if}
				</div>
				<div class="mt-2.5 flex w-full items-center gap-2.5">
					<MessageCircle size={18} class="opacity-50" />
					<p>{repliesCount ? repliesCount : '0'}</p>
					<div class="relative flex" bind:this={menu}>
						<button
							onclick={(e) => {
								e.preventDefault();
								e.stopPropagation();
								if (pressClicked()) openRegiorgMenu();
							}}
							class="group flex cursor-pointer items-center outline-none select-none [-webkit-touch-callout:none]"
							title={regiorged ? 'Regiorged' : 'Regiorgio or quote'}
							aria-label="Regiorgio or quote"
							aria-haspopup="menu"
							aria-expanded={menuOpen}
							onpointerdown={(e) => pressStart(e, 'regiorg')}
							onpointermove={pressMove}
							onpointerup={pressEnd}
							onpointercancel={pressEnd}
							oncontextmenu={(e) => contextMenu(e, 'regiorg')}
						>
							<Repeat
								size={19}
								class="{regiorged ? 'text-accent' : 'text-foreground'} {$isMobile
									? ''
									: `transition-colors duration-100 ease-in-out ${
											!regiorged && $user ? 'group-hover:text-accent' : ''
									  }`}"
							/>
						</button>
						{#if menuOpen}
							<div
								class="absolute {menuUp
									? 'bottom-full mb-[5px]'
									: 'top-full mt-[5px]'} left-0 z-50 flex w-max flex-col rounded-[5px] border border-accent bg-background p-[5px]"
								role="menu"
							>
								<button
									role="menuitem"
									class="cursor-pointer rounded-[5px] px-2.5 py-[5px] text-left outline-none hover:bg-white/5 focus-visible:bg-white/5 {regiorged
										? 'text-danger'
										: ''}"
									onclick={(e) => {
										e.stopPropagation();
										setRegiorg(!regiorged);
									}}>{regiorged ? 'Undo regiorgio' : 'Regiorgio'}</button
								>
								{#if multi}
									<button
										role="menuitem"
										class="cursor-pointer rounded-[5px] px-2.5 py-[5px] text-left outline-none hover:bg-white/5 focus-visible:bg-white/5"
										onclick={(e) => {
											e.stopPropagation();
											showAsPicker('regiorg');
										}}>Regiorgio as…</button
									>
								{/if}
								<button
									role="menuitem"
									class="cursor-pointer rounded-[5px] px-2.5 py-[5px] text-left outline-none hover:bg-white/5 focus-visible:bg-white/5"
									onclick={(e) => {
										e.stopPropagation();
										startQuote();
									}}>Quote</button
								>
							</div>
						{/if}
						{#if asPicker === 'regiorg'}
							<ProfilePicker
								title="Regiorgio as…"
								profiles={asEntries}
								loading={!viewers}
								onpick={pickAs}
								onclose={() => (asPicker = null)}
							/>
						{/if}
					</div>
					<div class="cursor-pointer hover:underline">
						<div
							role="button"
							tabindex="0"
							title="Regiorgios and quotes"
							onkeypress={(e) => {
								e.stopPropagation();
								showing = 'regiorgs';
							}}
							onclick={(e) => {
								e.stopPropagation();
								showing = 'regiorgs';
							}}
						>
							{regiorgs + quotes}
						</div>
					</div>
					<div class="relative flex items-center">
						<button
							onclick={(e) => {
								e.preventDefault();
								e.stopPropagation();
								if (pressClicked()) setLike(!liked);
							}}
							onpointerdown={(e) => pressStart(e, 'like')}
							onpointermove={pressMove}
							onpointerup={pressEnd}
							onpointercancel={pressEnd}
							oncontextmenu={(e) => contextMenu(e, 'like')}
							class="group flex cursor-pointer items-center outline-none select-none [-webkit-touch-callout:none]"
							title={liked ? 'Unlike' : 'Like'}
							aria-label="Like"
							aria-pressed={liked}
						>
							{#key likePop}
								<span class="flex {likePop ? 'like-pop' : ''}"
									><Heart
										size={20}
										class="{liked ? 'fill-danger text-danger' : 'text-foreground'} {$isMobile
											? ''
											: `transition-[fill,color] duration-100 ease-in-out ${
													!liked && $user ? 'group-hover:fill-foreground' : ''
											  }`}"
									/></span
								>
							{/key}
						</button>
						{#if asPicker === 'like'}
							<ProfilePicker
								title="Like as…"
								profiles={asEntries}
								loading={!viewers}
								onpick={pickAs}
								onclose={() => (asPicker = null)}
							/>
						{/if}
					</div>
					<div class="cursor-pointer hover:underline">
						<div
							role="button"
							tabindex="0"
							onkeypress={(e) => {
								e.stopPropagation();
								showing = 'likes';
							}}
							onclick={(e) => {
								e.stopPropagation();
								showing = 'likes';
							}}
						>
							{likes ? likes : '0'}
						</div>
					</div>
					{#if ratio}
						<span
							class="rounded-[5px] border border-[#bb5353] px-1.5 text-[0.7rem] font-extrabold tracking-wider text-[#bb5353]"
							title="This reply has {percent}% of the likes between it and @{post.reply_to
								?.username}'s post ({likes} vs {parentLikes})">RATIO {percent}%</span
						>
					{/if}
					<div class="relative flex" bind:this={shareMenu}>
						<button
							onclick={(e) => {
								e.preventDefault();
								e.stopPropagation();
								toggleShareMenu();
							}}
							class="group flex cursor-pointer items-center outline-none select-none [-webkit-tap-highlight-color:transparent]"
							aria-label="Share post"
							title="Share"
							aria-haspopup="menu"
							aria-expanded={shareOpen}
							bind:this={shareButton}
						>
							<Forward
								size={21}
								class="text-foreground {$isMobile
									? ''
									: 'transition-colors duration-100 ease-in-out group-hover:text-accent'}"
							/>
						</button>
						{#if shareOpen}
							<!-- drawn over the share button, like the regiorgio menu. the keys are handled on the
							document, the click only keeps a tap on its padding from opening the post -->
							<!-- svelte-ignore a11y_click_events_have_key_events -->
							<div
								class="absolute right-0 {shareUp
									? 'bottom-0'
									: 'top-0'} z-50 flex w-max min-w-48 flex-col rounded-[5px] border border-accent bg-background p-[5px]"
								role="menu"
								aria-label="Share post"
								tabindex="-1"
								onclick={stop}
							>
								{#if $user}
									<button
										role="menuitem"
										class={shareItemClass}
										onclick={(e) => {
											e.stopPropagation();
											sendViaMessage();
										}}><MessageCircle size={18} />Send via message</button
									>
								{:else}
									<a role="menuitem" class={shareItemClass} href="/login" onclick={stop}
										><MessageCircle size={18} />Log in to send via message</a
									>
								{/if}
								<button
									role="menuitem"
									class={shareItemClass}
									onclick={(e) => {
										e.stopPropagation();
										copyLink();
									}}><LinkIcon size={18} />Copy link</button
								>
								<button
									role="menuitem"
									class={shareItemClass}
									onclick={(e) => {
										e.stopPropagation();
										shareAsImage();
									}}><ImageIcon size={18} />Share as image</button
								>
								{#if canNativeShare}
									<button
										role="menuitem"
										class={shareItemClass}
										onclick={(e) => {
											e.stopPropagation();
											nativeShare();
										}}><Share size={18} />Share via…</button
									>
								{/if}
								{#if $user && $user.username !== post.user.username}
									<button
										role="menuitem"
										class={shareItemClass}
										onclick={(e) => {
											e.stopPropagation();
											shareOpen = false;
											openReport({ kind: 'post', id: post.id, username: post.user.username });
										}}><Flag size={18} />Report post</button
									>
								{/if}
							</div>
						{/if}
					</div>
					{#if canPin}
						<button
							class="group flex cursor-pointer items-center outline-none"
							aria-label={isPinned ? 'Unpin post' : 'Pin post'}
							title={isPinned ? 'Unpin from profile' : 'Pin to profile'}
							onclick={(e) => {
								e.preventDefault();
								e.stopPropagation();
								togglePin();
							}}
						>
							<Pin
								size={17}
								class="{isPinned ? 'text-accent' : 'text-foreground'} {$isMobile
									? ''
									: 'transition-colors duration-100 ease-in-out group-hover:text-accent'}"
							/>
						</button>
					{/if}
					{#if canTimelinePin}
						<button
							class="group flex cursor-pointer items-center outline-none"
							aria-label={isTimelinePinned ? 'Unpin from timeline' : 'Pin to timeline'}
							title={isTimelinePinned
								? 'Unpin from the timeline'
								: 'Pin to the timeline for everyone'}
							onclick={(e) => {
								e.preventDefault();
								e.stopPropagation();
								toggleTimelinePin();
							}}
						>
							<Pin
								size={17}
								class="{isTimelinePinned ? 'text-accent' : 'text-foreground'} {$isMobile
									? ''
									: 'transition-colors duration-100 ease-in-out group-hover:text-accent'}"
							/>
						</button>
					{/if}
					{#if $user && (me === post.user.username || page.data.role !== 'user')}
						<button
							class="group flex cursor-pointer items-center outline-none"
							aria-label="Delete post"
							onclick={(e) => {
								e.preventDefault();
								e.stopPropagation();
								isModalOpen = true;
							}}
						>
							<Trash
								size={16}
								class="text-foreground opacity-40 {$isMobile ? '' : 'group-hover:opacity-80'}"
							/>
						</button>
					{/if}
				</div>
			</div>
		</div>
	</div>
	{#if repliesPromise}
		<div class="flex justify-end">
			<div
				class="relative w-[90.5%] before:absolute before:top-0 before:-left-5 before:block before:h-[calc(100%-74px)] before:w-px before:bg-accent"
			>
				{#await repliesPromise}
					Loading replies...
				{:then replies}
					<Posts posts={replies} replies={true} showThread={true} />
				{/await}
			</div>
		</div>
	{/if}
</div>

<style>
	/* the heart a double tap leaves where it landed: pops in, settles, then floats away */
	.double-tap-heart {
		transform: translate(-50%, -50%) rotate(var(--tilt)) scale(0);
		animation: heart-burst 850ms cubic-bezier(0.2, 0.9, 0.3, 1) forwards;
	}

	@keyframes heart-burst {
		0% {
			opacity: 0;
			transform: translate(-50%, -50%) rotate(var(--tilt)) scale(0.2);
		}
		15% {
			opacity: 1;
			transform: translate(-50%, -50%) rotate(var(--tilt)) scale(1.2);
		}
		28% {
			transform: translate(-50%, -50%) rotate(var(--tilt)) scale(0.92);
		}
		40%,
		65% {
			opacity: 1;
			transform: translate(-50%, -50%) rotate(var(--tilt)) scale(1);
		}
		100% {
			opacity: 0;
			transform: translate(-50%, -140%) rotate(var(--tilt)) scale(0.75);
		}
	}

	/* the like button bounces when the post gets liked */
	.like-pop {
		animation: like-pop 380ms cubic-bezier(0.2, 0.9, 0.3, 1.4);
	}

	@keyframes like-pop {
		0% {
			transform: scale(1);
		}
		35% {
			transform: scale(1.35);
		}
		70% {
			transform: scale(0.9);
		}
		100% {
			transform: scale(1);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.double-tap-heart {
			transform: translate(-50%, -50%);
			animation: heart-fade 700ms ease-out forwards;
		}

		.like-pop {
			animation: none;
		}

		@keyframes heart-fade {
			0%,
			60% {
				opacity: 1;
			}
			100% {
				opacity: 0;
			}
		}
	}
</style>
