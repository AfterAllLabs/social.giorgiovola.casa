<script lang="ts">
	import '@fontsource-variable/manrope';
	import '../app.css';
	import { onMount, untrack } from 'svelte';
	import Sidebar from '#lib/components/Sidebar.svelte';
	import Rail from '#lib/components/Rail.svelte';
	import TopBar from '#lib/components/TopBar.svelte';
	import BottomNav from '#lib/components/BottomNav.svelte';
	import MobileHeader from '#lib/components/MobileHeader.svelte';
	import ActingAsBar from '#lib/components/ActingAsBar.svelte';
	import type { LayoutProps } from './$types';
	import { user, isMobile, notisCount, messagesCount } from '#lib/store.js';
	import { resetInboxUnread, setInboxUnread } from '#lib/inboxUnread.svelte.js';
	import { page } from '$app/state';
	import LoadingOverlay from '#lib/components/LoadingOverlay.svelte';
	import ImageViewer from '#lib/components/ImageViewer.svelte';
	import PhotoEditor from '#lib/components/PhotoEditor.svelte';
	import AvatarCropper from '#lib/components/AvatarCropper.svelte';
	import ProfileCard from '#lib/components/ProfileCard.svelte';
	import ShareDialog from '#lib/components/ShareDialog.svelte';
	import ShareImageDialog from '#lib/components/ShareImageDialog.svelte';
	import ReportDialog from '#lib/components/ReportDialog.svelte';
	import ComposeSheet from '#lib/components/ComposeSheet.svelte';
	import ConnectionStatus from '#lib/components/ConnectionStatus.svelte';
	import Splash from '#lib/components/Splash.svelte';
	import NavHistory from '#lib/components/NavHistory.svelte';
	import PullToRefresh from '#lib/components/PullToRefresh.svelte';
	import AudioHost from '#lib/components/AudioHost.svelte';
	import NowPlaying from '#lib/components/NowPlaying.svelte';
	// side effect import: starts listening for the browser's install prompt for the /install page
	import '#lib/install.svelte.js';
	import { PUBLIC_URL } from '$app/env/public';
	import type { Song, VoiceNote } from '#lib/types.js';
	import { audioPreview, songLabel } from '#lib/mediaPreview.js';
	import { connectRealtime, disconnectRealtime, onRealtime, onResume } from '#lib/realtime.js';
	import { invalidateAll } from '$app/navigation';
	import { syncPush } from '#lib/push.js';
	import { syncTimeCookies } from '#lib/time.svelte.js';
	import { watchKeyboard } from '#lib/keyboard.svelte.js';
	import { watchAppUpdates } from '#lib/appUpdate.js';
	import { isOffline, offline, syncOfflineSession } from '#lib/offline.svelte.js';

	let { data, children }: LayoutProps = $props();

	// an open chat fills the screen: narrow screens drop the header for it (its back arrow shows
	// the unread count instead)
	const isChat = (id: string | null) =>
		id === '/messages/[username]' || id === '/messages/groups/[id]';
	// the messages index is wide too: conversation list beside an empty chat
	const isWide = (id: string | null) => isChat(id) || id === '/messages';
	// no panel on mouse devices: the page is made of black blocks of its own (home: composer and
	// timeline; an open post: the post, the reply composer and the replies), stacked in a column
	// as tall as the panel would be so the last block can fill the rest
	const isSplit = (id: string | null) => id === '/' || id === '/@[username]/[post]';
	// sizes of the centred group on mouse devices (app.css)
	const frame = (id: string | null) => `frame frame-sidebar ${isWide(id) ? 'frame-wide' : ''}`;
	// what the stores hold comes from the layout's load: set at once (the server renders with it)
	// and again whenever a load brings new data, such as after a switch of the profile in use
	function applyData() {
		$user = data.user;
		$notisCount = data.notisCount;
		$messagesCount = data.messagesCount;
	}
	applyData();
	$effect.pre(() => {
		applyData();
		// a load brings fresh per-profile counts
		if (data.accounts) untrack(resetInboxUnread);
	});

	// a post or a profile drawn as on the site (#lib/server/socialCard.ts)
	const socialCard = () => `${PUBLIC_URL || page.url.origin}${page.url.pathname}/image.png`;
	// image-only posts have no text to quote, voice notes without a caption say so
	const postText = (post: {
		content: string;
		images?: string[];
		audio?: VoiceNote | null;
		song?: Song | null;
	}) =>
		post.content ||
		(post.audio
			? audioPreview(post.audio.duration_ms)
			: post.song
			? songLabel(post.song)
			: post.images?.length
			? '[image]'
			: '');

	// what link unfurlers show under the title: the text, and the song under it when the post has
	// one (its own, or the Deezer track its text links to)
	const postDescription = (post: {
		content: string;
		images?: string[];
		audio?: VoiceNote | null;
		song?: Song | null;
		link_song?: Song | null;
	}) => {
		const song = post.song ?? post.link_song;
		return song && post.content ? `${post.content}\n${songLabel(song)}` : postText(post);
	};
	// a profile's bio, and the song pinned to it
	const profileDescription = (user: { username: string }, bio: string, song: Song | null) =>
		[bio, song ? songLabel(song) : ''].filter(Boolean).join('\n') ||
		`Follow @${user.username} on social.giorgiovola.casa`;

	// adapter-node no longer rewrites the request URL to the public origin (SvelteKit 3 dropped
	// ORIGIN), so build absolute share URLs from PUBLIC_URL like the canonical link does
	const publicUrl = () => `${PUBLIC_URL || page.url.origin}${page.url.pathname}${page.url.search}`;

	const REFRESH_ON_RESUME = new Set([
		'/',
		'/@[username]',
		'/@[username]/[post]',
		'/hashtag/[tag]',
		'/notifications'
	]);

	// the stream is tied to the active profile (unread count), so reconnect when it changes
	let mounted = $state(false);
	const userId = $derived(data.user?.id ?? null);
	// signed out on a members-only instance the stream answers 401, and retrying it would only
	// show "Reconnecting…" on the login page
	$effect(() => {
		if (!mounted) return;
		const stop = userId === null && data.membersOnly;
		untrack(() => (stop ? disconnectRealtime() : connectRealtime()));
	});

	// push subscriptions belong to a session: bind this browser's one to the profile now in use
	$effect(() => {
		if (mounted && userId !== null) untrack(() => syncPush().catch(() => {}));
	});

	// the offline copies belong to the profile in use: none signed out, none of another account
	$effect(() => {
		const signedIn = data.user;
		if (mounted) untrack(() => syncOfflineSession(signedIn));
	});

	// unread count on the installed app's icon
	$effect(() => {
		if (!mounted || !('setAppBadge' in navigator)) return;
		if ($notisCount + $messagesCount > 0)
			navigator.setAppBadge($notisCount + $messagesCount).catch(() => {});
		else navigator.clearAppBadge().catch(() => {});
	});

	// unread count in the tab title too. pages set their own <title> (Svelte writes
	// document.title), so the prefix is re-applied whenever the title changes
	const titleCount = /^\(\d+\+?\) /;
	const applyTitleCount = (count: number) => {
		const base = document.title.replace(titleCount, '');
		const title = count > 0 ? `(${count > 99 ? '99+' : count}) ${base}` : base;
		// guard: setting the title fires the observer below again
		if (document.title !== title) document.title = title;
	};
	$effect(() => {
		if (mounted) applyTitleCount($notisCount + $messagesCount);
	});

	onMount(() => {
		const titleObserver = new MutationObserver(() => applyTitleCount($notisCount + $messagesCount));
		titleObserver.observe(document.head, { childList: true, subtree: true, characterData: true });
		return () => titleObserver.disconnect();
	});

	onMount(() => {
		mounted = true;
		// started without a network: the page itself is a saved copy (src/service-worker)
		if (isOffline()) offline.saved = true;
		syncTimeCookies(data.time);
		// the badge is the total over the account's profiles (`inbox` frames) or, when the setting
		// says so, the profile in use's count (`notifications` frames); the other kind is ignored
		const offNotifications = onRealtime('notifications', ({ count }) => {
			if (!data.inboxAll) $notisCount = count;
		});
		const offInbox = onRealtime('inbox', ({ profile, count, total }) => {
			setInboxUnread(profile, count);
			if (data.inboxAll) $notisCount = total;
		});
		const offMessages = onRealtime(
			'messages_unread',
			({ count, reactions }) => ($messagesCount = count + (reactions ?? 0))
		);
		// back from a dropped stream (a locked phone, a lost network): reload the feeds, which
		// can't tell what they missed. not every page: a settings form would lose what's being
		// typed. chats and the conversation list catch up by themselves on the `open` event
		const offResume = onResume(() => {
			if (REFRESH_ON_RESUME.has(page.route.id ?? '')) return invalidateAll();
		});
		return () => {
			offNotifications();
			offInbox();
			offMessages();
			offResume();
			disconnectRealtime();
		};
	});

	onMount(watchKeyboard);
	onMount(watchAppUpdates);

	onMount(async () => {
		if ('ontouchstart' in document.documentElement || navigator.maxTouchPoints > 0) {
			$isMobile = true;
		}

		const editing = () => {
			const el = document.activeElement;
			return el instanceof HTMLElement && (el.isContentEditable || el.matches('input, textarea'));
		};

		document.documentElement.style.setProperty('--fh', `${window.innerHeight}px`);
		window.addEventListener('resize', () => {
			// the on-screen keyboard shrinks the window too: resizing what --fh caps (a long post)
			// would move the field being typed in back under the keyboard
			if (editing()) return;
			document.documentElement.style.setProperty('--fh', `${window.innerHeight}px`);
		});

		// some browsers (Firefox on Android) don't bring the focused field back into view once
		// the keyboard has opened
		const viewport = window.visualViewport;
		viewport?.addEventListener('resize', () => {
			const el = document.activeElement;
			if (!editing() || !(el instanceof HTMLElement)) return;
			// the reply bar and the full screen composer fit themselves to what's visible: scrolling
			// them as well moves the visual viewport again (iOS), and they jump while typing
			if (el.closest('[data-keyboard-fit]')) return;
			requestAnimationFrame(() => {
				const rect = el.getBoundingClientRect();
				const bottom = viewport.offsetTop + viewport.height;
				if (rect.bottom > bottom || rect.top < viewport.offsetTop)
					el.scrollIntoView({ block: 'nearest' });
			});
		});
	});
</script>

<div class={frame(page.route.id)}>
	<Sidebar wide={isWide(page.route.id)} />
	<!-- the wide pages (messages) have the search and profile on top instead -->
	{#if !isWide(page.route.id)}
		<Rail />
	{/if}
	<TopBar wide={isWide(page.route.id)} />
	<!-- an open chat has its own input, with the bar joined under it (Chat) -->
	{#if !isChat(page.route.id)}
		<BottomNav />
	{/if}
	<!-- the voice note player: one <audio> for the whole app, and the pill showing what plays
		while its note is out of view. the rail has its own pill; elsewhere it floats above the
		bottom bar, or at the top of a chat, whose input is at the bottom -->
	<AudioHost />
	<div
		class="pointer-events-none fixed z-998 flex justify-center *:pointer-events-auto pointer-coarse:right-0 pointer-coarse:left-0 not-pointer-coarse:left-[calc(var(--left)+var(--side))] not-pointer-coarse:w-(--panel) {isChat(
			page.route.id
		)
			? 'top-[calc(env(safe-area-inset-top)+75px)] not-pointer-coarse:top-[calc(20px+var(--bar)+75px)]'
			: 'bottom-[calc(var(--bottom-bar)+10px)] not-pointer-coarse:bottom-10'} {isWide(page.route.id)
			? ''
			: 'not-pointer-coarse:rail:hidden'}"
	>
		<NowPlaying />
	</div>
	<ImageViewer />
	<ProfileCard />
	<ShareDialog />
	<ShareImageDialog />
	<ReportDialog />
	<ComposeSheet />
	<ConnectionStatus />
	<PhotoEditor />
	<AvatarCropper />
	<PullToRefresh />
	<NavHistory />
	<Splash />
</div>
<svelte:head>
	{#if page.route.id === '/@[username]/[post]' && !page.error}
		<!-- Primary Meta Tags -->
		<title>{`${page.data.post.user.name} : "${postText(page.data.post)}"`}</title>
		<meta name="title" content={`${page.data.post.user.name} on social.giorgiovola.casa`} />
		<meta name="description" content={postDescription(page.data.post)} />

		<!-- Open Graph / Facebook -->
		<meta property="og:type" content="article" />
		<meta property="og:url" content={publicUrl()} />
		<meta
			property="og:title"
			content={`${page.data.post.user.name} : "${postText(page.data.post)}"`}
		/>
		<meta property="og:description" content={postDescription(page.data.post)} />
		<meta property="og:image" content={socialCard()} />
		<meta property="og:image:type" content="image/png" />
		<meta property="og:image:width" content="1200" />
		<meta property="og:image:height" content="630" />
		{#if page.data.post.audio}
			<!-- a voice post's file is public (/uploads), like its images -->
			<meta
				property="og:audio"
				content={`${PUBLIC_URL || page.url.origin}${page.data.post.audio.url}`}
			/>
			<meta property="og:audio:type" content="audio/mp4" />
		{/if}
		<meta property="og:profile:username" content={page.data.post.user.username} />
		<meta
			property="og:article:published_time"
			content={new Date(page.data.post.created_at).toISOString()}
		/>

		<!-- Twitter -->
		<meta property="twitter:card" content="summary_large_image" />
		<meta property="twitter:url" content={publicUrl()} />
		<meta
			property="twitter:title"
			content={`${page.data.post.user.name} on social.giorgiovola.casa`}
		/>
		<meta property="twitter:description" content={postDescription(page.data.post)} />
		<meta property="twitter:image" content={socialCard()} />
	{:else if page.route.id === '/@[username]' && !page.error}
		<!-- Primary Meta Tags -->
		<title>{page.data.user.name} (@{page.data.user.username}) / social.giorgiovola.casa</title>
		<meta
			name="title"
			content={`${page.data.user.name} (@${page.data.user.username}) / social.giorgiovola.casa`}
		/>
		<meta
			name="description"
			content={profileDescription(page.data.user, page.data.bio, page.data.song)}
		/>

		<!-- Open Graph / Facebook -->
		<meta property="og:type" content="profile" />
		<meta property="og:url" content={publicUrl()} />
		<meta
			property="og:title"
			content={`${page.data.user.name} (@${page.data.user.username}) / social.giorgiovola.casa`}
		/>
		<meta
			property="og:description"
			content={profileDescription(page.data.user, page.data.bio, page.data.song)}
		/>
		<meta property="og:image" content={socialCard()} />
		<meta property="og:image:type" content="image/png" />
		<meta property="og:image:width" content="1200" />
		<meta property="og:image:height" content="630" />
		<meta property="og:profile:username" content={page.data.user.username} />
		<meta property="og:profile:first_name" content={page.data.user.name} />
		<!-- Twitter -->
		<meta property="twitter:card" content="summary_large_image" />
		<meta property="twitter:url" content={publicUrl()} />
		<meta
			property="twitter:title"
			content={`${page.data.user.name} (@${page.data.user.username}) / social.giorgiovola.casa`}
		/>
		<meta
			property="twitter:description"
			content={profileDescription(page.data.user, page.data.bio, page.data.song)}
		/>
		<meta property="twitter:image" content={socialCard()} />
	{:else}
		<!-- Primary Meta Tags -->
		<title>Social Giorgiovola Casa</title>
		<meta name="title" content="Social Giorgiovola Casa" />
		<meta
			name="description"
			content="Imagine a new way of thinking the social networking world. u got it? this isn't it, bye."
		/>
		<!-- Open Graph / Facebook -->
		<meta property="og:type" content="website" />
		<meta property="og:url" content="https://social.giorgiovola.casa/" />
		<meta property="og:title" content="Social Giorgiovola Casa" />
		<meta
			property="og:description"
			content="Imagine a new way of thinking the social networking world. u got it? this isn't it, bye."
		/>
		<meta property="og:image" content="/OpenGraph.png" />

		<!-- Twitter -->
		<meta property="twitter:url" content="https://social.giorgiovola.casa/" />
		<meta property="twitter:title" content="Social Giorgiovola Casa" />
		<meta
			property="twitter:description"
			content="Imagine a new way of thinking the social networking world. u got it? this isn't it, bye."
		/>
		<meta property="twitter:image" content={`${PUBLIC_URL}/OpenGraph.png`} />
	{/if}
	<link rel="canonical" href={`${PUBLIC_URL}${page.url.pathname}`} />
</svelte:head>
<!-- devices with a mouse: the logo, sidebar, header and content form one centred group (the
	`frame` variables in app.css). the header and sidebar share the page background and the content
	sits on a darker, rounded panel. the window still scrolls (infinite lists watch it), so a fixed
	frame paints the background around the panel's edges and the content scrolls under it. the
	spread "shadow" is a mask in the page colour, not a visible shadow -->
<div class={frame(page.route.id)}>
	<!-- prettier-ignore -->
	<div
		aria-hidden="true"
		class="pointer-events-none fixed bottom-5 left-[calc(var(--left)+var(--side))] z-997 w-(--panel) rounded-[15px] shadow-[0_0_0_100vmax_var(--color-background)] pointer-coarse:hidden top-[calc(20px+var(--bar))] {isWide(page.route.id)
			? ''
			: 'max-nav:right-0 max-nav:bottom-0 max-nav:w-auto max-nav:rounded-r-none max-nav:rounded-bl-none'}"
	></div>
	<!-- the panel (mouse) or room for the bottom bar (touch). the wide pages (messages) have no panel
		on mouse devices: their blocks (messages/+layout) are the black, rounded surfaces -->
	<main
		class="relative mt-20 flex justify-center not-pointer-coarse:mb-5 not-pointer-coarse:ml-[calc(var(--left)+var(--side))] not-pointer-coarse:w-(--panel) pointer-coarse:mt-0 not-pointer-coarse:mt-[calc(20px+var(--bar))] {isWide(
			page.route.id
		)
			? ''
			: 'not-pointer-coarse:min-h-[calc(100dvh-40px-var(--bar))] not-pointer-coarse:rounded-[15px] max-nav:not-pointer-coarse:mb-0 max-nav:not-pointer-coarse:w-auto max-nav:not-pointer-coarse:min-h-[calc(100dvh-20px-var(--bar))] max-nav:not-pointer-coarse:rounded-r-none max-nav:not-pointer-coarse:rounded-bl-none'} {isWide(
			page.route.id
		) || isSplit(page.route.id)
			? ''
			: 'not-pointer-coarse:bg-black'} {isChat(page.route.id)
			? 'max-lg:mt-0 max-lg:not-pointer-coarse:mt-[calc(20px+var(--bar))]'
			: 'pointer-coarse:pb-(--bottom-bar)'}"
	>
		<!-- an open chat takes the full width, and sits beside the conversation list on wide screens
			(messages/+layout) -->
		<div
			class="w-full {isWide(page.route.id)
				? 'pointer-coarse:p-5 pointer-coarse:lg:max-w-260'
				: 'max-w-160 p-5 max-nav:max-w-none'} {isSplit(page.route.id)
				? 'not-pointer-coarse:flex not-pointer-coarse:flex-col not-pointer-coarse:p-0'
				: ''}"
		>
			<!-- touch devices: the logo and a search bar on top. messages have their own (the
				list's search, the chat's back arrow) -->
			{#if !isWide(page.route.id)}
				<MobileHeader />
			{/if}
			<ActingAsBar split={isSplit(page.route.id)} />
			<!-- a switch of the profile in use starts the page again, so nothing it kept in its own
				state (a list, a draft) belongs to the previous profile -->
			{#key userId}
				{@render children()}
			{/key}
		</div>
		<!-- shows itself when a page change is slow -->
		<LoadingOverlay />
	</main>
</div>
