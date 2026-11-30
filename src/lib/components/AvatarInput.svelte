<script lang="ts">
	import type { Snippet } from 'svelte';
	import Camera from '@lucide/svelte/icons/camera';
	import type { User } from '#lib/types.js';
	import { getAvatar } from '#lib/utils.js';
	import { canCrop, cropAvatar } from '#lib/avatarCropper.svelte.js';

	type Props = {
		/** the profile whose picture this is; its current avatar shows until a new one is picked */
		user: Pick<User, 'username' | 'name' | 'avatar'>;
		id: string;
		size?: number;
		/** the picked (and cropped) picture, to upload on save */
		file?: File | null;
		/** the current picture is to be removed on save */
		remove?: boolean;
		disabled?: boolean;
		/** what sits next to the picture (the name), above the picture actions */
		children?: Snippet;
	};

	let {
		user,
		id,
		size = 60,
		file = $bindable(null),
		remove = $bindable(false),
		disabled = false,
		children
	}: Props = $props();

	const MAX_BYTES = 10 * 1024 * 1024;

	let input: HTMLInputElement | undefined = $state();
	let error = $state('');
	let preview: string | null = $state(null);

	$effect(() => {
		if (!file) {
			preview = null;
			return;
		}
		const url = URL.createObjectURL(file);
		preview = url;
		return () => URL.revokeObjectURL(url);
	});

	const src = $derived(preview ?? getAvatar({ ...user, avatar: remove ? null : user.avatar }, size));
	const hasPicture = $derived(!!file || (!!user.avatar && !remove));
	const pending = $derived(!!file || remove);

	const choose = () => input?.click();

	async function picked() {
		const picked = input?.files?.[0];
		// the same file can be picked again after a cancel
		if (input) input.value = '';
		if (!picked) return;
		error = '';
		// GIFs keep their animation: the server crops them square itself
		const out = canCrop(picked) ? await cropAvatar(picked) : picked;
		if (!out) return;
		if (out.size > MAX_BYTES) {
			error = 'Avatar too big, max size is 10mb';
			return;
		}
		file = out;
		remove = false;
	}

	function clear() {
		error = '';
		file = null;
		remove = !!user.avatar;
	}

	function undo() {
		error = '';
		file = null;
		remove = false;
	}

	const action =
		'cursor-pointer outline-none hover:underline focus-visible:underline disabled:cursor-default disabled:opacity-50';
</script>

<div class="flex min-w-0 flex-1 flex-col gap-2.5">
	{#if error}
		<p class="rounded-[5px] bg-danger p-[5px]">{error}</p>
	{/if}
	<div class="flex min-w-0 items-center gap-2.5">
		<button
			type="button"
			class="group relative shrink-0 cursor-pointer rounded-full outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-default"
			style:width="{size}px"
			style:height="{size}px"
			aria-label={hasPicture ? 'Change picture' : 'Choose picture'}
			title={hasPicture ? 'Change picture' : 'Choose picture'}
			{disabled}
			onclick={choose}
		>
			<img
				class="aspect-square max-w-none rounded-full object-cover transition-opacity group-hover:opacity-80"
				{src}
				alt=""
				width={size}
				height={size}
			/>
			<span
				class="absolute -right-0.5 -bottom-0.5 flex size-6 items-center justify-center rounded-full border border-accent bg-background"
			>
				<Camera size={13} strokeWidth={2} />
			</span>
		</button>
		<div class="flex min-w-0 flex-1 flex-col">
			{@render children?.()}
			<div class="flex flex-wrap items-center gap-x-2.5 text-[0.85em]">
				<button type="button" class="{action} text-accent" {disabled} onclick={choose}>
					{hasPicture ? 'Change picture' : 'Choose picture'}
				</button>
				{#if hasPicture}
					<button type="button" class="{action} text-danger" {disabled} onclick={clear}>
						Remove
					</button>
				{/if}
				{#if pending}
					<button type="button" class="{action} text-accent" {disabled} onclick={undo}>Undo</button>
					<span class="text-muted">Not saved yet</span>
				{/if}
			</div>
		</div>
		<input bind:this={input} class="hidden" {id} type="file" accept="image/*" onchange={picked} />
	</div>
</div>
