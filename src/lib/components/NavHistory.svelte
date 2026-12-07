<script lang="ts">
	import { onMount } from 'svelte';
	import { afterNavigate, beforeNavigate, onNavigate, refreshAll } from '$app/navigation';
	import { page, updated } from '$app/state';
	import { user } from '#lib/store.js';
	import { isActive } from '#lib/nav.js';
	import { leaveOverlays, motion, trackSections } from '#lib/history.svelte.js';
	import { flushSeen } from '#lib/seen.js';
	import { clearPageCache, endTraversal, startTraversal } from '#lib/pageCache.js';
	import { isOffline } from '#lib/offline.svelte.js';

	// the app's history behaviour (#lib/history.svelte.ts), mounted once in the root layout

	// the sections in the bottom bar's order, left to right (settings is in the profile menu, last)
	const sections = ['/', '/messages', '/notifications', '/settings'];
	const sectionOf = (url: URL) => sections.findIndex((href) => isActive(url.pathname, href));

	// another profile's pages must not come back from the cache
	let userId = $user?.id ?? null;
	$effect(() => {
		const id = $user?.id ?? null;
		if (id !== userId) clearPageCache();
		userId = id;
	});

	beforeNavigate((nav) => {
		if (nav.shallow) return;
		// what was looked at on this page is reported before the next one
		flushSeen();
		leaveOverlays(nav);
		// a new build is out (#lib/appUpdate.ts): a clicked link loads the page in full instead of
		// rendering it with this old code (SvelteKit's `version` docs). with overlays open,
		// leaveOverlays has taken over and goes on with a goto, reloaded below
		// not offline: the full load could only show a saved copy, or the offline page
		if (updated.current && nav.type === 'link' && !nav.willUnload && nav.to && !isOffline()) {
			if (page.state.overlays?.length) return;
			nav.cancel();
			location.href = nav.to.url.href;
			return;
		}
		if (nav.type !== 'popstate') return;
		startTraversal();
		// a page shown from the cache refreshes behind the scenes once it's up. offline that would
		// rerun the root layout's server load, which can't answer: keep what's shown
		nav.complete.then(
			() => {
				if (endTraversal() && !isOffline()) refreshAll();
			},
			() => endTraversal()
		);
	});

	afterNavigate((nav) => {
		if (nav.shallow) return;
		// back/forward and goto (redirects that replace the entry) can't be redone as a full load
		// beforehand without adding a history entry: the page reloads where it landed
		if (updated.current && (nav.type === 'popstate' || nav.type === 'goto') && !isOffline()) {
			location.reload();
			return;
		}
		trackSections(sections.filter((href) => isActive(page.url.pathname, href)));
	});

	// ---- page transitions (touch devices): pages slide in like a native stack

	// the browser already animated a swipe back (Safari): a second slide would play it twice
	let browserAnimated = false;
	onMount(() => {
		const onpopstate = (e: PopStateEvent) => {
			browserAnimated = !!(e as PopStateEvent & { hasUAVisualTransition?: boolean })
				.hasUAVisualTransition;
		};
		addEventListener('popstate', onpopstate);
		return () => removeEventListener('popstate', onpopstate);
	});

	onNavigate((nav) => {
		if (!document.startViewTransition || nav.shallow || nav.willUnload) return;
		if (!nav.from || !nav.to) return;
		if (!matchMedia('(pointer: coarse)').matches) return;
		if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
		if (nav.type === 'popstate' && browserAnimated) return;
		// a tab or filter of the same page swaps in place
		if (nav.from.url.pathname === nav.to.url.pathname) return;

		// between sections (feed → messages) the bar's order decides: a section to the right slides in
		// like an opened page, one to the left like a back, however it was reached
		const from = sectionOf(nav.from.url);
		const to = sectionOf(nav.to.url);
		const back =
			from >= 0 && to >= 0 && from !== to
				? to < from
				: motion.up || (nav.type === 'popstate' && nav.delta < 0);
		const root = document.documentElement;
		root.dataset.nav = back ? 'back' : 'forward';
		return new Promise((resolve) => {
			const transition = document.startViewTransition(async () => {
				resolve();
				await nav.complete;
			});
			transition.finished.finally(() => delete root.dataset.nav);
		});
	});
</script>
