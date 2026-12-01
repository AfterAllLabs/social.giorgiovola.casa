<script lang="ts">
	import { page } from '$app/state';
	import Button from '#lib/components/Button.svelte';
	import LyricsPicker from '#lib/components/LyricsPicker.svelte';
	import SongCard from '#lib/components/SongCard.svelte';
	import SongPicker from '#lib/components/SongPicker.svelte';
	import { labelClass } from '#lib/settings.js';
	import { withLyrics, type SongResult } from '#lib/songs.js';
	import type { Song } from '#lib/types.js';

	// the song pinned to a profile, in the profile's edit form: the same pickers as the composer.
	// It only edits `song`; the form's Save sends it (profileSongChange in songs.ts)
	type Props = {
		song: (Song & { has_preview?: boolean }) | null;
		disabled?: boolean;
		/** makes the ids of two on one page differ */
		id?: string;
	};

	let { song = $bindable(), disabled = false, id = 'profile-song' }: Props = $props();

	const music = $derived(page.data.music ?? null);

	let picking = $state(false);
	let editingLyrics = $state(false);

	function pick(picked: SongResult) {
		song = picked;
		picking = false;
	}
</script>

<!-- without music on the instance there is nothing to pick from -->
{#if music}
	<div class="flex flex-col gap-2.5" role="group" aria-labelledby="{id}-label">
		<span class={labelClass} id="{id}-label">Profile song</span>
		{#if song}
			<SongCard {song} link={false} hasPreview={song.has_preview ?? true} />
		{/if}
		{#if picking}
			<SongPicker onpick={pick} onclose={() => (picking = false)} />
		{:else}
			<div class="flex flex-wrap items-center gap-2.5">
				<Button size="sm" {disabled} onclick={() => (picking = true)}
					>{song ? 'Change song' : 'Choose a song'}</Button
				>
				{#if song}
					<Button size="sm" {disabled} onclick={() => (editingLyrics = true)}
						>{song.lyrics ? 'Edit lyrics' : 'Add lyrics'}</Button
					>
					<Button size="sm" variant="danger" {disabled} onclick={() => (song = null)}>Remove</Button
					>
				{/if}
			</div>
		{/if}
	</div>
{/if}

{#if editingLyrics && song}
	<LyricsPicker
		{song}
		lookup={music?.lyrics ?? false}
		onsave={(lines) => {
			if (song) song = withLyrics(song, lines);
			editingLyrics = false;
		}}
		onclose={() => (editingLyrics = false)}
	/>
{/if}
