<script lang="ts">
	import X from '@lucide/svelte/icons/x';
	import type { Snippet } from 'svelte';
	import type { HTMLAttributes } from 'svelte/elements';

	// what is attached to a draft (images, a GIF, a poll, a voice note, later a song) is shown in
	// the same frame and removed the same way: the ✕ in its top right corner
	type Props = Omit<HTMLAttributes<HTMLDivElement>, 'children'> & {
		/** removes the attachment; without it there is no ✕ (while it is being removed) */
		onremove?: () => void;
		/** the ✕'s accessible name */
		label?: string;
		/** keeps the focus on the field (the docked composer's keyboard stays up) */
		keepFocus?: (e: MouseEvent) => void;
		children: Snippet;
	};

	let {
		onremove,
		label = 'Remove',
		keepFocus,
		children,
		class: className = '',
		...rest
	}: Props = $props();
</script>

<div class="relative rounded-[5px] border border-line {className}" {...rest}>
	{@render children()}
	{#if onremove}
		<button
			type="button"
			title="Remove"
			aria-label={label}
			onmousedown={keepFocus}
			onclick={onremove}
			class="absolute top-0.5 right-0.5 z-1 flex size-5 cursor-pointer items-center justify-center rounded-full bg-background/80 outline-none hover:bg-danger focus-visible:bg-danger"
			><X size={12} /></button
		>
	{/if}
</div>
