<script lang="ts">
	import X from '@lucide/svelte/icons/x';
	import Music from '@lucide/svelte/icons/music';
	import { messageOf } from '#lib/api.js';
	import { resolveSong, type SongResult } from '#lib/songs.js';
	import Button from './Button.svelte';

	// shown when a Deezer track link was pasted into a composer: offers to attach the song instead
	// of leaving the link in the text
	type Props = {
		url: string;
		onattach: (song: SongResult) => void;
		ondismiss: () => void;
		/** keeps the focus on the field (the keyboard stays up) */
		keepFocus?: (e: MouseEvent) => void;
	};

	let { url, onattach, ondismiss, keepFocus }: Props = $props();

	let busy = $state(false);
	let error: string | null = $state(null);

	async function attach() {
		if (busy) return;
		busy = true;
		error = null;
		try {
			onattach(await resolveSong(url));
		} catch (e) {
			error = messageOf(e, 'Could not find that song.');
		} finally {
			busy = false;
		}
	}
</script>

<div
	class="flex flex-col gap-[5px] rounded-[5px] border border-accent bg-background p-[5px] text-[0.9em]"
	role="group"
	aria-label="Attach the Deezer link as a song"
>
	<div class="flex items-center gap-[5px]">
		<Music size={16} class="ml-[5px] shrink-0" />
		<span class="min-w-0 flex-1 truncate">Attach this Deezer link as a song?</span>
		<Button size="sm" variant="primary" disabled={busy} onmousedown={keepFocus} onclick={attach}
			>Attach song</Button
		>
		<button
			type="button"
			class="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-[5px] outline-none hover:bg-white/5 focus-visible:outline-2 focus-visible:outline-accent"
			aria-label="Keep the link"
			title="Keep the link"
			onmousedown={keepFocus}
			onclick={ondismiss}><X size={16} /></button
		>
	</div>
	{#if error}
		<p class="rounded-[5px] bg-danger p-[5px]" role="alert">{error}</p>
	{/if}
</div>
