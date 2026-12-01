<script lang="ts">
	// how much of a post's length is used, as a ring that fills up. only shows near the limit,
	// where it matters, with the characters left beside it
	type Props = { length: number; max: number };

	let { length, max }: Props = $props();

	const SHOW_FROM = 0.8;
	const R = 8;
	const C = 2 * Math.PI * R;

	const left = $derived(max - length);
	const over = $derived(left < 0);
	const shown = $derived(length >= max * SHOW_FROM);
	const filled = $derived(Math.min(1, length / max));
</script>

{#if shown}
	<span
		class="flex shrink-0 items-center gap-[5px] text-[0.8em] {over ? 'text-danger' : 'text-muted'}"
		role="img"
		aria-label={over ? `${-left} characters over the limit` : `${left} characters left`}
		title={over ? `${-left} characters over the limit` : `${left} characters left`}
	>
		<svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">
			<circle cx="11" cy="11" r={R} fill="none" stroke-width="2.5" class="stroke-line" />
			<circle
				cx="11"
				cy="11"
				r={R}
				fill="none"
				stroke-width="2.5"
				stroke-linecap="round"
				stroke-dasharray={C}
				stroke-dashoffset={C * (1 - filled)}
				transform="rotate(-90 11 11)"
				class={over ? 'stroke-danger' : 'stroke-accent'}
			/>
		</svg>
		{#if left <= 20}<span class="tabular-nums">{left}</span>{/if}
	</span>
{/if}
