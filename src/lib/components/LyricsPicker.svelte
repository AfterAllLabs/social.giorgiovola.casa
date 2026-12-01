<script lang="ts">
	import { onMount } from 'svelte';
	import X from '@lucide/svelte/icons/x';
	import { messageOf } from '#lib/api.js';
	import { afterPageChange, overlayEntry } from '#lib/history.svelte.js';
	import {
		MAX_LYRIC_CHARS,
		MAX_LYRIC_LINES,
		lyricsFit,
		trackLyrics,
		withLyrics
	} from '#lib/songs.js';
	import type { Song } from '#lib/types.js';
	import Button from './Button.svelte';
	import LoadingScreen from './LoadingScreen.svelte';
	import SongCard from './SongCard.svelte';

	// picks the lines shown on a song's card (the "lyric card"): the song's lyrics as tappable lines,
	// at most 4 in a row and 300 characters in all, or lines typed by the author. Lyrics are
	// copyrighted: they are only shown here, and only the excerpt is kept with the post
	type Props = {
		song: Song;
		/** the lyrics lookup is on (`music.lyrics`); without it only typing is offered */
		lookup: boolean;
		/** the chosen lines, or null to take the lyrics off the song */
		onsave: (lines: string[] | null) => void;
		onclose: () => void;
	};

	let { song, lookup, onsave, onclose }: Props = $props();

	const NAME = 'lyrics-picker';

	// the dialog is mounted for as long as it is open
	overlayEntry(
		NAME,
		() => true,
		() => onclose()
	);
	afterPageChange(() => onclose());

	// svelte-ignore state_referenced_locally
	const initial = song.lyrics?.lines ?? null;
	/** the lyrics from LRCLIB, null when it has none */
	let plain: string[] | null = $state(null);
	// svelte-ignore state_referenced_locally
	let loading = $state(lookup);
	let error: string | null = $state(null);
	// svelte-ignore state_referenced_locally
	let mode: 'pick' | 'type' = $state(lookup ? 'pick' : 'type');
	/** the first and last picked lines, as indexes of `plain` */
	let sel = $state<{ s: number; e: number } | null>(null);
	let typed = $state(initial?.join('\n') ?? '');
	let hint: string | null = $state(null);
	let hintTimeout: ReturnType<typeof setTimeout>;

	const isLine = (i: number) => !!plain && (plain[i] ?? '').trim() !== '';
	const textOf = (i: number) => (plain?.[i] ?? '').trim();

	/** the lines between two indexes of `plain` without the blank ones that separate verses */
	function linesBetween(s: number, e: number) {
		const lines: string[] = [];
		for (let i = s; i <= e; i++) if (isLine(i)) lines.push(textOf(i));
		return lines;
	}

	const picked = $derived(sel ? linesBetween(sel.s, sel.e) : []);
	const typedLines = $derived(
		typed
			.split('\n')
			.map((l) => l.trim())
			.filter(Boolean)
	);
	const lines = $derived(mode === 'pick' ? picked : typedLines);
	const chars = $derived(lines.join('').length);
	const valid = $derived(lines.length > 0 && lyricsFit(lines));

	function tell(message: string) {
		hint = message;
		clearTimeout(hintTimeout);
		hintTimeout = setTimeout(() => (hint = null), 3000);
	}

	function nextLine(from: number, step: 1 | -1) {
		for (let i = from + step; plain && i >= 0 && i < plain.length; i += step)
			if (isLine(i)) return i;
		return -1;
	}

	/** A tap on a line: starts a pick, extends it by the next line, or takes a line off its ends. */
	function tap(i: number) {
		if (!isLine(i)) return;
		const range = sel;
		if (!range || i < range.s || i > range.e) {
			const next =
				range && i === nextLine(range.e, 1)
					? { s: range.s, e: i }
					: range && i === nextLine(range.s, -1)
					? { s: i, e: range.e }
					: { s: i, e: i };
			if (!lyricsFit(linesBetween(next.s, next.e))) {
				tell(`Up to ${MAX_LYRIC_LINES} lines and ${MAX_LYRIC_CHARS} characters.`);
				// a tap elsewhere starts over from that line instead
				if (range && lyricsFit([textOf(i)])) sel = { s: i, e: i };
				return;
			}
			sel = next;
		} else if (range.s === range.e) sel = null;
		else if (i === range.s) sel = { s: nextLine(i, 1), e: range.e };
		else if (i === range.e) sel = { s: range.s, e: nextLine(i, -1) };
		else sel = { s: i, e: i };
	}

	/** The index range of `wanted` in the lyrics (compared loosely), when they are there. */
	function locate(all: string[], wanted: string[]) {
		const norm = (s: string) => s.trim().toLowerCase();
		const target = wanted.map(norm);
		const flat = all.map((l, index) => ({ index, text: norm(l) })).filter((l) => l.text);
		for (let at = 0; at + target.length <= flat.length; at++)
			if (target.every((t, k) => flat[at + k].text === t))
				return { s: flat[at].index, e: flat[at + target.length - 1].index };
		return null;
	}

	onMount(() => {
		let gone = false;
		if (lookup)
			trackLyrics(song.id)
				.then((result) => {
					if (gone) return;
					plain = result.plain?.some((l) => l.trim()) ? result.plain : null;
					if (!plain) {
						mode = 'type';
						return;
					}
					// editing: what was picked from the lyrics shows picked again
					const found = initial && locate(plain, initial);
					if (found) sel = found;
					else if (initial) mode = 'type';
				})
				.catch((e) => {
					if (gone) return;
					error = messageOf(e, 'Could not load the lyrics.');
					mode = 'type';
				})
				.finally(() => {
					if (!gone) loading = false;
				});
		const onKey = (e: KeyboardEvent) => {
			if (e.key !== 'Escape') return;
			e.stopPropagation();
			onclose();
		};
		window.addEventListener('keydown', onKey, true);
		// the page behind doesn't scroll under it
		const overflow = document.body.style.overflow;
		document.body.style.overflow = 'hidden';
		return () => {
			gone = true;
			window.removeEventListener('keydown', onKey, true);
			document.body.style.overflow = overflow;
			clearTimeout(hintTimeout);
		};
	});

	const tab = (active: boolean) =>
		`cursor-pointer border-b-2 pb-[5px] font-bold outline-none focus-visible:text-accent ${
			active ? 'border-accent' : 'border-transparent opacity-60 hover:opacity-100'
		}`;
</script>

<!-- on top of the composer's own dialog (data-modal-above keeps its Escape and focus trap quiet) -->
<div
	data-modal-above
	role="presentation"
	class="fixed inset-0 z-1001 flex items-center justify-center bg-background/60 p-2.5 backdrop-blur-[2px] sm:p-5"
	onclick={(e) => {
		if (e.target === e.currentTarget) onclose();
	}}
>
	<div
		role="dialog"
		aria-modal="true"
		aria-label="Add lyrics to {song.title}"
		tabindex="-1"
		class="flex max-h-full w-full max-w-[520px] flex-col gap-2.5 overflow-hidden rounded-md border border-accent bg-background p-5 text-foreground"
	>
		<div class="flex items-start gap-2.5">
			<div class="min-w-0 flex-1">
				<h3 class="font-extrabold">Lyrics</h3>
				<p class="truncate text-[0.85em] text-muted">{song.title} — {song.artist}</p>
			</div>
			<button
				type="button"
				class="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-[5px] outline-none hover:bg-white/5 focus-visible:outline-2 focus-visible:outline-accent"
				aria-label="Close"
				title="Close"
				onclick={onclose}><X size={20} /></button
			>
		</div>
		{#if lookup && !loading && plain}
			<nav class="flex gap-5 text-[0.9em]">
				<button
					type="button"
					class={tab(mode === 'pick')}
					aria-current={mode === 'pick' ? 'true' : undefined}
					onclick={() => (mode = 'pick')}>From the song</button
				>
				<button
					type="button"
					class={tab(mode === 'type')}
					aria-current={mode === 'type' ? 'true' : undefined}
					onclick={() => (mode = 'type')}>Type them yourself</button
				>
			</nav>
		{/if}
		<div class="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto overscroll-contain">
			{#if error}
				<p class="rounded-[5px] bg-danger p-[5px] text-[0.85em]" role="alert">{error}</p>
			{/if}
			{#if loading}
				<div class="flex justify-center p-5" aria-busy="true"><LoadingScreen size={24} /></div>
			{:else if mode === 'pick' && plain}
				<p class="text-[0.85em] text-muted">
					Tap up to {MAX_LYRIC_LINES} lines in a row to show on the song.
				</p>
				<div
					class="max-h-[40dvh] min-h-24 shrink-0 overflow-y-auto overscroll-contain rounded-[5px] border border-line py-[5px]"
					role="group"
					aria-label="Lyrics"
				>
					{#each plain as line, i (i)}
						{#if line.trim()}
							{@const on = !!sel && i >= sel.s && i <= sel.e}
							<button
								type="button"
								class="block w-full cursor-pointer px-2.5 py-[3px] text-left wrap-anywhere outline-none focus-visible:bg-white/5 {on
									? 'bg-accent/25 font-bold'
									: 'hover:bg-white/5'}"
								aria-pressed={on}
								onclick={() => tap(i)}>{line}</button
							>
						{:else}
							<!-- prettier-ignore -->
							<div class="h-2.5" aria-hidden="true"></div>
						{/if}
					{/each}
				</div>
			{:else}
				<label class="flex flex-col gap-[5px]">
					<span class="text-[0.8em] opacity-80">
						{lookup && !error
							? 'No lyrics found for this song. Type the lines to show.'
							: 'Type the lines to show on the song.'}
					</span>
					<!-- prettier-ignore -->
					<textarea
						class="min-h-24 resize-none border-b bg-transparent p-[5px] outline-none focus:border-accent"
						bind:value={typed}
						rows="4"
						placeholder="One line per row"
						spellcheck="true"
					></textarea>
				</label>
			{/if}
			{#if !loading}
				<p
					class="text-[0.8em] {lines.length > MAX_LYRIC_LINES || chars > MAX_LYRIC_CHARS
						? 'text-danger'
						: 'text-muted'}"
					aria-live="polite"
				>
					{lines.length} of {MAX_LYRIC_LINES} lines · {chars} of {MAX_LYRIC_CHARS} characters
				</p>
				{#if hint}
					<p class="rounded-[5px] bg-danger p-[5px] text-[0.85em]" role="alert">{hint}</p>
				{/if}
			{/if}
			{#if lines.length > 0 && lyricsFit(lines)}
				<!-- what it will look like -->
				<SongCard song={withLyrics(song, lines)} link={false} class="shrink-0" />
			{/if}
		</div>
		<div class="flex flex-wrap items-center justify-end gap-2.5">
			{#if initial}
				<Button variant="danger" size="sm" class="mr-auto" onclick={() => onsave(null)}
					>Remove lyrics</Button
				>
			{/if}
			<Button size="sm" onclick={onclose}>Cancel</Button>
			<Button variant="primary" size="sm" disabled={!valid} onclick={() => onsave(lines)}
				>Use these lines</Button
			>
		</div>
	</div>
</div>
