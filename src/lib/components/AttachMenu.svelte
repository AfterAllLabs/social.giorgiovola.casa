<script lang="ts">
	import Plus from '@lucide/svelte/icons/plus';
	import { MediaQuery } from 'svelte/reactivity';
	import type { AttachItem } from '#lib/attachMenu.js';
	import { afterPageChange, hasOverlay, overlayEntry } from '#lib/history.svelte.js';
	import { visibleBottom } from '#lib/keyboard.svelte.js';

	// the "＋" button of a composer and its menu of what can be attached: a popover beside the
	// button on mouse devices, a bottom sheet with labelled rows on touch devices
	type Props = {
		items: AttachItem[];
		/** keeps the focus on the field (the keyboard stays up) */
		keepFocus?: (e: MouseEvent) => void;
		/** the button's look; its default matches the composer's toolbar */
		buttonClass?: string;
		label?: string;
		title?: string;
	};

	const NAME = 'attach-menu';

	let {
		items,
		keepFocus,
		buttonClass = 'flex cursor-pointer items-center rounded-[5px] p-[5px] outline-none hover:bg-white/5 focus-visible:outline-2 focus-visible:outline-accent',
		label = 'Add to your message',
		title = 'Add'
	}: Props = $props();

	const touch = new MediaQuery('(pointer: coarse)');
	let open = $state(false);
	let root: HTMLDivElement | undefined = $state();
	let menu: HTMLDivElement | undefined = $state();
	let list: HTMLDivElement | undefined = $state();
	let up = $state(false);
	let maxHeight: number | undefined = $state();
	let atRight = $state(false);
	/** an item waiting for the sheet's history entry to go */
	let queued: AttachItem | null = $state(null);

	// back (or the gesture) closes the sheet. the popover is no overlay: it closes by itself
	overlayEntry(
		NAME,
		() => open && touch.current,
		() => (open = false)
	);
	afterPageChange(() => (open = false));
	// nothing to add (everything attached already): no menu
	$effect(() => {
		if (items.length === 0) open = false;
	});

	function select(item: AttachItem) {
		open = false;
		// an item that opens an overlay of its own waits until the sheet's entry is gone
		if (item.afterClose && touch.current && hasOverlay(NAME)) queued = item;
		else item.onselect();
	}

	$effect(() => {
		if (!queued || open || hasOverlay(NAME)) return;
		const item = queued;
		queued = null;
		item.onselect();
	});

	// the popover opens upwards when there's more room above (a field at the bottom of the screen),
	// or against the other edge when it wouldn't fit
	$effect(() => {
		void items.length;
		if (!open || !menu || !list || touch.current || !root) return;
		const anchor = root.getBoundingClientRect();
		const below = visibleBottom() - anchor.bottom - 15;
		const above = anchor.top - 15;
		const height = menu.offsetHeight - list.clientHeight + list.scrollHeight;
		up = height > below && above > below;
		maxHeight = Math.max(120, up ? above : below);
		const rect = menu.getBoundingClientRect();
		if (rect.right > window.innerWidth - 10) atRight = true;
		else if (rect.left < 10) atRight = false;
	});

	// Escape closes it, and so does a press anywhere else (the button toggles it by itself)
	$effect(() => {
		if (!open) return;
		const onPointer = (e: PointerEvent) => {
			if (touch.current || !root) return;
			if (!root.contains(e.target as Node)) open = false;
		};
		const onKey = (e: KeyboardEvent) => {
			if (e.key === 'Escape') {
				e.stopPropagation();
				open = false;
			}
		};
		document.addEventListener('pointerdown', onPointer, true);
		document.addEventListener('keydown', onKey, true);
		return () => {
			document.removeEventListener('pointerdown', onPointer, true);
			document.removeEventListener('keydown', onKey, true);
		};
	});

	// focus moves into the popover so it works from the keyboard. not on touch devices: that
	// would close the on-screen keyboard
	$effect(() => {
		if (open && !touch.current)
			queueMicrotask(() => menu?.querySelector<HTMLElement>('[role=menuitem]')?.focus());
	});

	function onMenuKey(e: KeyboardEvent) {
		if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
		const rows = [...(menu?.querySelectorAll<HTMLElement>('[role=menuitem]') ?? [])];
		if (rows.length === 0) return;
		e.preventDefault();
		const at = rows.indexOf(document.activeElement as HTMLElement);
		const next = e.key === 'ArrowDown' ? at + 1 : at - 1;
		rows[(next + rows.length) % rows.length].focus();
	}
</script>

{#if items.length > 0}
	<div bind:this={root} class="relative flex">
		<button
			type="button"
			{title}
			aria-label={label}
			aria-haspopup="menu"
			aria-expanded={open}
			onmousedown={keepFocus}
			onclick={() => (open = !open)}
			class={buttonClass}
			><Plus size={20} strokeWidth={1.8} class={open ? 'text-accent' : ''} /></button
		>
		{#if open}
			<!-- a touch sheet's dimmed backdrop: a tap on it closes the menu -->
			<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
			<!-- prettier-ignore -->
			<div
				class="fixed inset-0 z-998 bg-black/50 not-pointer-coarse:hidden"
				onclick={(e) => {
					e.stopPropagation();
					open = false;
				}}
			></div>
			<!-- the click only keeps a tap inside from reaching what is under the menu -->
			<div
				bind:this={menu}
				data-attach-menu
				role="menu"
				aria-label={label}
				tabindex="-1"
				class="z-999 flex flex-col border border-accent bg-background pointer-coarse:fixed pointer-coarse:right-0 pointer-coarse:bottom-0 pointer-coarse:left-0 pointer-coarse:max-h-[70dvh] pointer-coarse:rounded-t-md pointer-coarse:p-2.5 pointer-coarse:pb-[calc(10px+env(safe-area-inset-bottom))] not-pointer-coarse:absolute not-pointer-coarse:w-max not-pointer-coarse:max-w-[min(22rem,calc(100vw-20px))] not-pointer-coarse:min-w-56 not-pointer-coarse:rounded-[5px] not-pointer-coarse:p-[5px] {up
					? 'not-pointer-coarse:bottom-full not-pointer-coarse:mb-[5px]'
					: 'not-pointer-coarse:top-full not-pointer-coarse:mt-[5px]'} {atRight
					? 'not-pointer-coarse:right-0'
					: 'not-pointer-coarse:left-0'}"
				style:max-height={maxHeight !== undefined && !touch.current ? `${maxHeight}px` : undefined}
				onclick={(e) => e.stopPropagation()}
				onkeydown={onMenuKey}
			>
				<p class="px-2.5 py-[5px] text-[0.8em] text-muted">{title}</p>
				<div bind:this={list} class="flex min-h-0 flex-col overflow-y-auto overscroll-contain">
					{#each items as item (item.id)}
						<button
							type="button"
							role="menuitem"
							class="flex min-h-11 w-full cursor-pointer items-center gap-2.5 rounded-[5px] px-2.5 py-[5px] text-left outline-none hover:bg-white/5 focus-visible:bg-white/5 sm:min-h-9"
							onmousedown={keepFocus}
							onclick={(e) => {
								e.stopPropagation();
								select(item);
							}}
						>
							<item.icon size={20} strokeWidth={1.8} class="shrink-0" />
							<span class="flex min-w-0 flex-1 flex-col">
								<span class="truncate font-bold">{item.label}</span>
								<span class="truncate text-[0.8em] text-muted">{item.hint}</span>
							</span>
						</button>
					{/each}
				</div>
			</div>
		{/if}
	</div>
{/if}
