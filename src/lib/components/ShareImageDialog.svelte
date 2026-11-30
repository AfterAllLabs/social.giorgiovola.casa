<script lang="ts">
	import Check from '@lucide/svelte/icons/check';
	import Copy from '@lucide/svelte/icons/copy';
	import Download from '@lucide/svelte/icons/download';
	import Share from '@lucide/svelte/icons/share';
	import X from '@lucide/svelte/icons/x';
	import { errorOf } from '#lib/api.js';
	import Button from '#lib/components/Button.svelte';
	import LoadingScreen from '#lib/components/LoadingScreen.svelte';
	import { afterPageChange, overlayEntry } from '#lib/history.svelte.js';
	import { modal } from '#lib/modal.js';
	import { closeShareImage, shareImage } from '#lib/shareImage.svelte.js';

	const target = $derived(shareImage.target);
	const open = $derived(target !== null);
	const filename = $derived(target ? `sgc-${target.username}-${target.id}.png` : 'sgc-post.png');

	let loading = $state(false);
	let error = $state('');
	let actionError = $state('');
	let copied = $state(false);
	let blob: Blob | null = $state(null);
	let objectUrl = $state('');
	let attempt = $state(0);

	const file = $derived(blob ? new File([blob], filename, { type: 'image/png' }) : null);
	const canNativeShare = $derived(
		!!file &&
			typeof navigator !== 'undefined' &&
			typeof navigator.share === 'function' &&
			(navigator.canShare?.({ files: [file] }) ?? false)
	);
	const canCopy = $derived(
		typeof ClipboardItem !== 'undefined' &&
			typeof navigator !== 'undefined' &&
			typeof navigator.clipboard?.write === 'function'
	);

	afterPageChange(closeShareImage);
	overlayEntry('share-image', () => open, closeShareImage);

	$effect(() => {
		const current = target;
		void attempt;
		if (!current) {
			blob = null;
			objectUrl = '';
			error = '';
			actionError = '';
			copied = false;
			loading = false;
			return;
		}
		const controller = new AbortController();
		let url = '';
		loading = true;
		error = '';
		actionError = '';
		copied = false;
		blob = null;
		objectUrl = '';

		(async () => {
			try {
				const res = await fetch(`/api/v1/posts/${current.id}/image`, {
					signal: controller.signal
				});
				if (!res.ok) {
					error = (await errorOf(res)).message || 'Could not render the post image';
					return;
				}
				const nextBlob = await res.blob();
				if (controller.signal.aborted) return;
				url = URL.createObjectURL(nextBlob);
				blob = nextBlob;
				objectUrl = url;
			} catch (e) {
				if ((e as Error).name === 'AbortError') return;
				error = 'Could not render the post image';
			} finally {
				if (!controller.signal.aborted) loading = false;
			}
		})();

		return () => {
			controller.abort();
			if (url) URL.revokeObjectURL(url);
		};
	});

	async function shareFile() {
		if (!file) return;
		actionError = '';
		try {
			await navigator.share({ files: [file] });
		} catch (e) {
			if ((e as Error).name !== 'AbortError') actionError = 'Could not share the image';
		}
	}

	async function copyImage() {
		if (!blob || !canCopy) return;
		actionError = '';
		try {
			await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
			copied = true;
			target?.notify?.('Image copied!');
			setTimeout(() => (copied = false), 2000);
		} catch {
			actionError = 'Could not copy the image';
		}
	}

	function onDownload() {
		target?.notify?.('Image saved!');
	}
</script>

<dialog
	class="fixed top-0 left-0 z-999 m-0 h-full w-screen border-none bg-background/20 p-0 text-foreground backdrop-blur-[2px]"
	{open}
	aria-modal="true"
	aria-labelledby="share-image-title"
	use:modal={{ open, onclose: closeShareImage }}
>
	{#if target}
		<div class="flex h-full items-end justify-center sm:items-center">
			<!-- a bottom sheet on phones, a centered dialog elsewhere -->
			<div
				data-modal-panel
				class="flex max-h-full w-full flex-col gap-2.5 overflow-hidden rounded-t-md border-t border-accent bg-background p-5 pb-[calc(20px+env(safe-area-inset-bottom))] sm:w-[calc(90%+2px)] sm:max-w-[520px] sm:rounded-md sm:border sm:bg-background/80 sm:pb-5"
			>
				<div class="flex items-center gap-2.5">
					<h3 id="share-image-title" class="flex-1 font-bold">Share as image</h3>
					<button
						class="flex size-8 cursor-pointer items-center justify-center outline-none"
						aria-label="Close"
						onclick={closeShareImage}
					>
						<X size={26} class="text-danger" />
					</button>
				</div>

				{#if loading}
					<div class="flex min-h-48 items-center justify-center">
						<LoadingScreen size={48} />
					</div>
				{:else if error}
					<p class="rounded-[5px] bg-danger p-[5px]" role="alert">{error}</p>
					<Button variant="default" class="w-full" onclick={() => attempt++}>Try again</Button>
				{:else if objectUrl}
					<div
						class="flex max-h-[60vh] items-center justify-center overflow-auto rounded-[5px] border border-line bg-black/50 p-2.5"
					>
						<img
							src={objectUrl}
							alt="Shareable image of @{target.username}'s post"
							class="max-h-[55vh] w-auto max-w-full rounded-[5px] object-contain"
						/>
					</div>

					{#if actionError}
						<p class="rounded-[5px] bg-danger p-[5px]" role="alert">{actionError}</p>
					{/if}

					<div class="flex flex-wrap gap-2.5">
						{#if canNativeShare}
							<Button variant="primary" size="lg" class="flex-1" onclick={shareFile}>
								<Share size={18} />
								Share…
							</Button>
						{/if}
						{#if canCopy}
							<Button
								variant={canNativeShare ? 'default' : 'primary'}
								size="lg"
								class="flex-1"
								onclick={copyImage}
							>
								{#if copied}
									<Check size={18} />
									Copied
								{:else}
									<Copy size={18} />
									Copy image
								{/if}
							</Button>
						{/if}
						<Button
							variant={!canNativeShare && !canCopy ? 'primary' : 'default'}
							size="lg"
							class="flex-1"
							href={objectUrl}
							download={filename}
							onclick={onDownload}
						>
							<Download size={18} />
							Download
						</Button>
					</div>
				{/if}
			</div>
		</div>
	{/if}
</dialog>
