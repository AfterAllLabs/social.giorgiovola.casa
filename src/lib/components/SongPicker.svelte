<script lang="ts">
	import { onMount } from 'svelte';
	import CircleX from '@lucide/svelte/icons/circle-x';
	import X from '@lucide/svelte/icons/x';
	import Play from '@lucide/svelte/icons/play';
	import Pause from '@lucide/svelte/icons/pause';
	import LoaderCircle from '@lucide/svelte/icons/loader-circle';
	import Music from '@lucide/svelte/icons/music';
	import { page } from '$app/state';
	import { messageOf } from '#lib/api.js';
	import { isSongCurrent, noPreview, player, toggle } from '#lib/audioPlayer.svelte.js';
	import { formatDuration } from '#lib/mediaPreview.js';
	import { coverSrc, searchSongs, type SongResult } from '#lib/songs.js';
	import LoadingScreen from './LoadingScreen.svelte';

	// the song search, where the GIF picker would be: the results come through our own server
	// (Deezer can't be called from a browser), 20 at a time
	type Props = {
		onpick: (song: SongResult) => void;
		onclose: () => void;
		/** the list's height (a tailwind class). Size it with --vv-height (keyboard.svelte.ts) so
		 * it shrinks above an on-screen keyboard instead of pushing the field off screen */
		height?: string;
	};

	let {
		onpick,
		onclose,
		height = 'h-[min(18rem,calc(var(--vv-height,100dvh)*0.4))]'
	}: Props = $props();

	const DEBOUNCE_MS = 350;

	let query = $state('');
	/** the query the shown results are for */
	let shownQuery = $state('');
	let items: SongResult[] = $state([]);
	let cursor: string | null = null;
	let hasNext = $state(false);
	let loading = $state(false);
	let error: string | null = $state(null);
	let input: HTMLInputElement | undefined = $state();
	let list: HTMLDivElement | undefined = $state();
	let sentinel: HTMLDivElement | undefined = $state();
	let controller: AbortController | null = null;
	let debounce: ReturnType<typeof setTimeout> | undefined;

	const previews = $derived(page.data.music?.previews ?? false);

	/** Loads the next page of `shownQuery`, or the first one of a new query. */
	async function load(fresh: boolean) {
		if (fresh) {
			controller?.abort();
			items = [];
			cursor = null;
			hasNext = false;
			error = null;
			list?.scrollTo({ top: 0 });
			if (!shownQuery) {
				loading = false;
				return;
			}
		} else if (loading || !hasNext) return;
		const ctrl = new AbortController();
		controller = ctrl;
		loading = true;
		try {
			const result = await searchSongs(shownQuery, cursor, ctrl.signal);
			if (ctrl.signal.aborted) return;
			items = [...items, ...result.items];
			cursor = result.next_cursor;
			hasNext = !!result.next_cursor && result.items.length > 0;
		} catch (e) {
			if (ctrl.signal.aborted) return;
			error = messageOf(e, 'Could not search for songs.');
			hasNext = false;
		} finally {
			if (controller === ctrl) loading = false;
		}
	}

	function onInput() {
		clearTimeout(debounce);
		debounce = setTimeout(search, DEBOUNCE_MS);
	}

	function search() {
		clearTimeout(debounce);
		if (query.trim() === shownQuery) return;
		shownQuery = query.trim();
		void load(true);
	}

	function clearSearch() {
		query = '';
		search();
		input?.focus();
	}

	const touch = () => matchMedia('(pointer: coarse)').matches;

	/** Puts the on-screen keyboard away, so the results get the room it took. */
	function dismissKeyboard() {
		if (touch() && document.activeElement === input) input?.blur();
	}

	onMount(() => {
		// a mouse: type right away. On touch the keyboard would cover the results, so it's put
		// away (tapping the search field brings it back)
		const active = document.activeElement;
		if (!touch()) input?.focus();
		else if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement)
			active.blur();
		const onKey = (e: KeyboardEvent) => {
			if (e.key !== 'Escape') return;
			e.stopPropagation();
			onclose();
		};
		window.addEventListener('keydown', onKey, true);
		return () => {
			window.removeEventListener('keydown', onKey, true);
			clearTimeout(debounce);
			controller?.abort();
		};
	});

	// dragging the results puts the keyboard away, like native pickers do
	$effect(() => {
		const el = list;
		if (!el) return;
		el.addEventListener('touchmove', dismissKeyboard, { passive: true });
		return () => el.removeEventListener('touchmove', dismissKeyboard);
	});

	// the next page once the end of the list scrolls into view
	$effect(() => {
		if (!sentinel || !list) return;
		const observer = new IntersectionObserver(
			(entries) => {
				if (entries.some((e) => e.isIntersecting)) void load(false);
			},
			{ root: list, rootMargin: '200px' }
		);
		observer.observe(sentinel);
		return () => observer.disconnect();
	});

	const iconButton =
		'flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-[5px] outline-none hover:bg-white/5 focus-visible:outline-2 focus-visible:outline-accent pointer-coarse:size-10';
</script>

<div
	class="flex flex-col gap-[5px] rounded-[5px] border border-accent bg-background p-2.5"
	role="dialog"
	aria-label="Choose a song"
>
	<div class="flex items-center gap-[5px]">
		<input
			bind:this={input}
			bind:value={query}
			oninput={onInput}
			onkeydown={(e) => {
				if (e.key !== 'Enter') return;
				// the form around it would send the post
				e.preventDefault();
				// the keyboard's search key: show the results now
				search();
				dismissKeyboard();
			}}
			class="min-w-0 flex-1 border-b bg-transparent p-[5px] outline-none focus:border-accent pointer-coarse:py-2 [&::-webkit-search-cancel-button]:hidden"
			type="search"
			placeholder="Search for a song or artist"
			aria-label="Search for a song or artist"
			enterkeyhint="search"
			autocomplete="off"
			autocapitalize="off"
			spellcheck="false"
			maxlength="100"
		/>
		{#if query}
			<button
				type="button"
				title="Clear search"
				aria-label="Clear search"
				onclick={clearSearch}
				class="{iconButton} text-muted"><CircleX size={18} /></button
			>
		{/if}
		<button
			type="button"
			title="Close"
			aria-label="Close songs"
			onclick={onclose}
			class={iconButton}><X size={20} /></button
		>
	</div>
	<div bind:this={list} class="{height} overflow-y-auto overscroll-contain">
		{#if error && items.length === 0}
			<p class="p-2.5 text-[0.85em] text-muted" role="alert">{error}</p>
		{:else if !shownQuery}
			<p class="p-2.5 text-[0.85em] text-muted">Search for the song you want to share.</p>
		{:else if !loading && items.length === 0}
			<p class="p-2.5 text-[0.85em] text-muted">No songs found.</p>
		{/if}
		<ul class="flex flex-col">
			{#each items as song (song.id)}
				{@const current = isSongCurrent(song)}
				{@const playing = current && player.playing}
				{@const cover = coverSrc(song.cover)}
				<li class="flex items-center gap-[5px] rounded-[5px] hover:bg-white/5">
					<button
						type="button"
						class="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-[5px] p-[5px] text-left outline-none focus-visible:outline-2 focus-visible:outline-accent"
						onclick={() => onpick(song)}
					>
						{#if cover}
							<img
								class="size-10 shrink-0 rounded-[5px] object-cover"
								src={cover}
								alt=""
								referrerpolicy="no-referrer"
								width="40"
								height="40"
								loading="lazy"
							/>
						{:else}
							<span
								class="flex size-10 shrink-0 items-center justify-center rounded-[5px] bg-white/10"
								><Music size={18} /></span
							>
						{/if}
						<span class="flex min-w-0 flex-1 flex-col">
							<span class="flex items-center gap-[5px]">
								<span class="truncate font-bold">{song.title}</span>
								{#if song.explicit}
									<span
										class="shrink-0 rounded-full bg-white/15 px-[5px] text-[0.75em] font-bold"
										title="Explicit">E</span
									>
								{/if}
							</span>
							<span class="truncate text-[0.85em] text-muted">{song.artist}</span>
						</span>
						<span class="shrink-0 text-[0.8em] text-muted tabular-nums"
							>{formatDuration(song.duration_ms)}</span
						>
					</button>
					{#if previews && song.has_preview && !noPreview(song)}
						<button
							type="button"
							class={iconButton}
							aria-label={playing ? `Pause ${song.title}` : `Play a preview of ${song.title}`}
							title={playing ? 'Pause preview' : 'Play preview'}
							onclick={() => toggle({ song })}
						>
							{#if current && player.loading}
								<LoaderCircle size={18} class="animate-spin" />
							{:else if playing}
								<Pause size={18} class="fill-current" />
							{:else}
								<Play size={18} class="fill-current" />
							{/if}
						</button>
					{/if}
				</li>
			{/each}
		</ul>
		{#if loading}
			<div class="flex justify-center p-2.5" aria-busy="true"><LoadingScreen size={24} /></div>
		{/if}
		<!-- prettier-ignore -->
		<div bind:this={sentinel} class="h-px"></div>
	</div>
	<p class="text-right text-[0.75em] text-muted">Powered by Deezer</p>
</div>
