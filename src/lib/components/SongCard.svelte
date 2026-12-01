<script lang="ts">
	import Play from '@lucide/svelte/icons/play';
	import Pause from '@lucide/svelte/icons/pause';
	import LoaderCircle from '@lucide/svelte/icons/loader-circle';
	import Music from '@lucide/svelte/icons/music';
	import { page } from '$app/state';
	import {
		isSongCurrent,
		markOnScreen,
		noPreview,
		player,
		songKey,
		songProgress,
		toggle
	} from '#lib/audioPlayer.svelte.js';
	import { songLabel } from '#lib/mediaPreview.js';
	import { coverSrc } from '#lib/songs.js';
	import type { Song } from '#lib/types.js';

	// a song attached to a post or message: the cover, title, artist and album, a play button for
	// the 30 second preview and a link to the track on Deezer. With lyrics the lines lead, in a
	// larger quote above a compact song row (the "lyric card"). `compact`: one line of text, for
	// quotes and replies, where the whole card is already a link
	type Props = {
		song: Song;
		compact?: boolean;
		/** where it is, for the now-playing pill's link back */
		href?: string;
		/** a link to Deezer around the card (off in the composer, where it is only a preview) */
		link?: boolean;
		/** whether the track has a preview, when known (search results); posts only know it plays
		 * once it is tried */
		hasPreview?: boolean;
		/** without its own frame, inside an attachment's frame (the composer) */
		bare?: boolean;
		class?: string;
	};

	let {
		song,
		compact = false,
		href,
		link = true,
		hasPreview = true,
		bare = false,
		class: className = ''
	}: Props = $props();

	const cover = $derived(coverSrc(song.cover));
	const lyrics = $derived(song.lyrics?.lines.length ? song.lyrics.lines : null);
	const previews = $derived(
		(page.data.music?.previews ?? false) && hasPreview && !noPreview(song)
	);
	const current = $derived(isSongCurrent(song));
	const playing = $derived(current && player.playing);
	const loading = $derived(current && player.loading);
	const progress = $derived(songProgress(song));
	const track = $derived({ song, href });

	let root = $state<HTMLElement>();

	// the pill hides while a card of its song is in view
	$effect(() => {
		if (!root) return;
		const key = songKey(song);
		let off: (() => void) | null = null;
		const observer = new IntersectionObserver(([entry]) => {
			if (entry.isIntersecting && !off) off = markOnScreen(key);
			else if (!entry.isIntersecting && off) {
				off();
				off = null;
			}
		});
		observer.observe(root);
		return () => {
			observer.disconnect();
			off?.();
		};
	});

	function onToggle(e: MouseEvent) {
		// not the post's or the message's click, nor the card's link
		e.stopPropagation();
		e.preventDefault();
		toggle(track);
	}
</script>

{#snippet playIcon(size: number)}
	{#if loading}
		<LoaderCircle {size} class="animate-spin" />
	{:else if playing}
		<Pause {size} class="fill-current" />
	{:else}
		<Play {size} class="fill-current" />
	{/if}
{/snippet}

{#if compact}
	<p class="truncate text-[0.9em] text-muted {className}">{songLabel(song)}</p>
{:else}
	<!-- a click or key inside never opens the post or message around it -->
	<!-- svelte-ignore a11y_no_noninteractive_element_interactions, a11y_click_events_have_key_events -->
	<div
		bind:this={root}
		role="group"
		aria-label="Song: {song.title}, {song.artist}"
		class="relative flex w-full max-w-100 flex-col gap-2.5 overflow-hidden text-foreground {bare
			? ''
			: 'rounded-[10px] border border-line bg-black/70 p-2.5'} {className}"
		onclick={(e) => e.stopPropagation()}
	>
		{#if link}
			<!-- covers the card, under the play button and the lyrics' selection: a tap on the card
				opens the track on Deezer -->
			<!-- prettier-ignore -->
			<a
				class="absolute inset-0 z-0 hover:no-underline"
				href={song.url}
				target="_blank"
				rel="noopener noreferrer"
				aria-label="Open {song.title} by {song.artist} on Deezer"
			></a>
		{/if}
		{#if lyrics}
			<p
				class="border-l-2 border-accent pl-2.5 text-[1.1em] leading-snug font-extrabold wrap-anywhere whitespace-pre-line"
			>
				{lyrics.join('\n')}
			</p>
		{/if}
		<div class="flex items-center gap-2.5">
			{#if lyrics}
				{#if cover}
					<img
						class="size-6 shrink-0 rounded-[5px] object-cover"
						src={cover}
						alt=""
						referrerpolicy="no-referrer"
						width="24"
						height="24"
						loading="lazy"
					/>
				{:else}
					<span class="flex size-6 shrink-0 items-center justify-center rounded-[5px] bg-white/10"
						><Music size={14} /></span
					>
				{/if}
				<p class="min-w-0 flex-1 truncate text-[0.9em]">
					<span class="font-bold">{song.title}</span>
					<span class="opacity-80">— {song.artist}</span>
				</p>
				{#if song.explicit}
					<span class="rounded-full bg-white/15 px-[5px] text-[0.75em] font-bold" title="Explicit"
						>E</span
					>
				{/if}
				{#if previews}
					<button
						type="button"
						class="relative z-1 flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full outline-none hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-accent"
						aria-label={playing ? 'Pause preview' : 'Play preview'}
						title={playing ? 'Pause preview' : 'Play preview'}
						onclick={onToggle}>{@render playIcon(18)}</button
					>
				{/if}
			{:else}
				<div class="relative size-14 shrink-0">
					{#if cover}
						<img
							class="size-14 rounded-[5px] object-cover"
							src={cover}
							alt=""
							referrerpolicy="no-referrer"
							width="56"
							height="56"
							loading="lazy"
						/>
					{:else}
						<span class="flex size-14 items-center justify-center rounded-[5px] bg-white/10"
							><Music size={24} /></span
						>
					{/if}
					{#if previews}
						<button
							type="button"
							class="absolute inset-0 z-1 flex cursor-pointer items-center justify-center rounded-[5px] outline-none focus-visible:outline-2 focus-visible:outline-accent {playing ||
							loading
								? 'bg-black/50'
								: 'bg-black/30 hover:bg-black/50'}"
							aria-label={playing ? 'Pause preview' : 'Play preview'}
							title={playing ? 'Pause preview' : 'Play preview'}
							onclick={onToggle}>{@render playIcon(22)}</button
						>
					{/if}
				</div>
				<div class="flex min-w-0 flex-1 flex-col">
					<p class="flex items-center gap-[5px]">
						<span class="truncate font-bold">{song.title}</span>
						{#if song.explicit}
							<span
								class="shrink-0 rounded-full bg-white/15 px-[5px] text-[0.75em] font-bold"
								title="Explicit">E</span
							>
						{/if}
					</p>
					<p class="truncate text-[0.9em] text-muted">
						{song.artist}{song.album ? ` · ${song.album}` : ''}
					</p>
				</div>
			{/if}
		</div>
		<p class="-mt-[5px] flex justify-end gap-2.5 text-[0.75em] text-muted">
			{#if link}
				<a
					class="relative z-1 text-muted"
					href="https://song.link/d/{encodeURIComponent(song.id)}"
					target="_blank"
					rel="noopener noreferrer"
					aria-label="Open {song.title} in another music app">Open in…</a
				>
				<a
					class="relative z-1 text-muted"
					href={song.url}
					target="_blank"
					rel="noopener noreferrer"
					aria-label="{song.title} on Deezer">Deezer</a
				>
			{:else}
				<span>Deezer</span>
			{/if}
		</p>
		{#if current}
			<!-- the 30 seconds of the preview -->
			<div class="absolute inset-x-0 bottom-0 h-0.5 bg-white/10" aria-hidden="true">
				<div class="h-full bg-accent" style:width="{progress * 100}%"></div>
			</div>
		{/if}
	</div>
{/if}
