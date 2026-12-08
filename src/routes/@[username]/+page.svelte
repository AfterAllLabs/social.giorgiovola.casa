<script lang="ts">
	import Button from '#lib/components/Button.svelte';
	import type { PageProps } from './$types';
	import Posts from '#lib/components/Posts.svelte';
	import Post from '#lib/components/Post.svelte';
	import { user } from '#lib/store.js';
	import { api, messageOf } from '#lib/api.js';
	import { forgetOffline } from '#lib/offline.svelte.js';
	import Avatar from '#lib/components/Avatar.svelte';
	import ModerationControls from '#lib/components/ModerationControls.svelte';
	import { getAvatar, websiteLabel } from '#lib/utils.js';
	import { openImage } from '#lib/imageViewer.svelte.js';
	import { openReport } from '#lib/report.svelte.js';
	import Flag from '@lucide/svelte/icons/flag';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import SearchIcon from '@lucide/svelte/icons/search';
	import X from '@lucide/svelte/icons/x';
	import { tick } from 'svelte';
	import SongCard from '#lib/components/SongCard.svelte';
	import { page } from '$app/state';
	import ProfilePicker from '#lib/components/ProfilePicker.svelte';
	import { actingAs, myProfiles, withAs } from '#lib/actingAs.svelte.js';

	let { data }: PageProps = $props();

	let error: string | null = $state(null);
	let profile = $derived(data.user);
	// writable derived: reset on navigation, updated by the follow button
	let follow = $derived(data.follow);
	// writable derived: cleared when the pinned post is deleted
	let pinned = $derived(data.pinned);
	let bio = $derived(data.bio);
	let website = $derived(data.website);
	let followBusy = $state(false);

	// ---- search within the profile's posts and replies (?q=, in place of the tabs)
	// writable derived: closed again when the url changes (another tab or profile, a cleared
	// search), but not when a like or a follow reloads the data (invalidate keeps the url)
	let searchOpen = $derived.by(() => {
		void page.url.href;
		return false;
	});
	let searchInput: HTMLInputElement | undefined = $state();
	const searching = $derived(!!data.query || searchOpen);
	const tab = $derived(data.query ? null : data.tab);

	async function toggleSearch() {
		if (data.query) return searchInput?.focus();
		searchOpen = !searchOpen;
		await tick();
		searchInput?.focus();
	}

	const tabClass = (active: boolean) =>
		`flex-1 border-b-2 p-2.5 text-center text-foreground hover:no-underline ${
			active ? 'border-accent' : 'border-transparent opacity-60 hover:opacity-100'
		}`;

	const nf = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });

	// "A, B, and 3 others", like the profile card
	const followedByText = $derived.by(() => {
		const { users, total } = data.followedBy;
		const names = users.map((u) => u.name);
		const rest = total - names.length;
		if (rest > 0) return `${names.join(', ')}, and ${rest} other${rest === 1 ? '' : 's'}`;
		if (names.length > 1) return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
		return names[0] ?? '';
	});

	async function toggleFollow() {
		followBusy = true;
		try {
			follow = await api(`users/${profile.username}/follow`, {
				method: follow.followed ? 'DELETE' : 'PUT'
			});
			error = null;
		} catch (e) {
			error = messageOf(e, 'Could not update follow');
		} finally {
			followBusy = false;
		}
	}

	// ---- follow as another of your profiles: the account's profiles (but the one being viewed) with
	// whether each follows this profile, from the profile as each of them sees it
	const shownAs = $derived(actingAs()?.username ?? $user?.username);
	const followers = $derived(myProfiles().filter((p) => p.username !== profile.username));
	let followPicker = $state(false);
	let followStates: Record<string, boolean> | null = $state(null);

	async function showFollowPicker() {
		if (followPicker) return (followPicker = false);
		followPicker = true;
		followStates = null;
		const name = encodeURIComponent(profile.username);
		try {
			const entries = await Promise.all(
				followers.map(async (p) => {
					// the profile in use acts without a header
					const as = p.username === $user?.username ? null : p.username;
					const { followed } = await api<{ followed: boolean }>(`users/${name}`, { as });
					return [p.username, followed] as const;
				})
			);
			if (followPicker) followStates = Object.fromEntries(entries);
		} catch (e) {
			followPicker = false;
			error = messageOf(e, 'Could not load your profiles');
		}
	}

	async function followAs(username: string) {
		const target = !followStates?.[username];
		followPicker = false;
		followBusy = true;
		try {
			const as = username === $user?.username ? null : username;
			const stats = await api<typeof follow>(`users/${profile.username}/follow`, {
				method: target ? 'PUT' : 'DELETE',
				as
			});
			// the button shows the profile the page is shown as: for another one only the count moves
			follow = username === shownAs ? stats : { ...follow, followers: stats.followers };
			error = null;
		} catch (e) {
			error = messageOf(e, 'Could not update follow');
		} finally {
			followBusy = false;
		}
	}

	async function logout() {
		try {
			await api('auth/logout', { method: 'POST' });
		} catch {
			// signed out already
		}
		// nothing read here stays on the device, like /logout
		await forgetOffline();
		// the realtime stream and the whole page belong to the account that was signed in
		location.href = '/';
	}
</script>

{#if error}
	<p class="mb-5 rounded-[5px] bg-danger p-[5px]">{error}</p>
{/if}
<!-- mobile: avatar and actions on one row, details full width below (like twitter);
	sm and up: avatar | details | actions -->
<div
	class="mb-5 grid grid-cols-[auto_1fr] gap-2.5 [grid-template-areas:'avatar_actions'_'info_info'] sm:grid-cols-[auto_1fr_auto] sm:[grid-template-areas:'avatar_info_actions']"
>
	<button
		type="button"
		class="shrink-0 cursor-zoom-in self-start rounded-full [grid-area:avatar] outline-none focus-visible:ring-2 focus-visible:ring-accent"
		aria-label="Expand {profile.name}'s avatar"
		onclick={() => openImage([getAvatar(profile, 1024)])}
	>
		<Avatar size={60} user={profile} clickable={false} />
	</button>

	<div class="min-w-0 [grid-area:info]">
		<h2 class="break-words">{profile.name}</h2>
		<p>
			@{profile.username}
			{#if data.bot}
				<span
					class="ml-1 rounded-full border border-accent px-2 align-middle text-[0.75em] text-accent"
					>bot</span
				>
			{/if}
		</p>
		{#if bio}
			<p class="mt-2 break-words whitespace-pre-line">{bio}</p>
		{/if}
		{#if website}
			<a
				class="mt-1 block break-all"
				href={website}
				target="_blank"
				rel="noopener noreferrer nofollow ugc">{websiteLabel(website)}</a
			>
		{/if}
		{#if data.song && page.data.music}
			<SongCard song={data.song} class="mt-2.5" href="/@{profile.username}" />
		{/if}
		<p class="mt-1 flex gap-3 text-[0.9em] text-muted">
			<a class="text-inherit" href={withAs(`/@${profile.username}/following`)}
				><b class="text-foreground">{nf.format(follow.following)}</b> following</a
			>
			<a class="text-inherit" href={withAs(`/@${profile.username}/followers`)}
				><b class="text-foreground">{nf.format(follow.followers)}</b>
				{follow.followers === 1 ? 'follower' : 'followers'}</a
			>
		</p>
		{#if data.followedBy.total > 0}
			<a
				class="mt-2 flex items-center gap-2.5 text-[0.85em] text-muted"
				href={withAs(`/@${profile.username}/followers/known`)}
			>
				<span class="flex shrink-0">
					{#each data.followedBy.users as u, i (u.username)}
						<span class="rounded-full ring-2 ring-background {i > 0 ? '-ml-2' : ''}">
							<Avatar size={24} user={u} clickable={false} />
						</span>
					{/each}
				</span>
				<span>Followed by {followedByText}</span>
			</a>
		{/if}
	</div>
	{#if $user && data.self}
		<div class="flex gap-2.5 self-center justify-self-end [grid-area:actions] sm:self-start">
			<!-- editing lives in the settings; this is the shortcut people look for on their profile -->
			<Button size="sm" href="/settings/profile">Edit profile</Button>
			<Button variant="danger" size="sm" onclick={logout}>Logout</Button>
		</div>
	{:else if $user}
		<div class="flex gap-2.5 self-center justify-self-end [grid-area:actions] sm:self-start">
			<Button
				size="sm"
				variant={follow.followed ? 'default' : 'primary'}
				disabled={followBusy}
				onclick={toggleFollow}>{follow.followed ? 'Unfollow' : 'Follow'}</Button
			>
			{#if followers.length > 1}
				<!-- follow as another of your profiles -->
				<div class="relative flex">
					<Button
						size="sm"
						class="size-8"
						title="Follow as…"
						aria-label="Follow as another profile"
						aria-haspopup="menu"
						aria-expanded={followPicker}
						onclick={showFollowPicker}><ChevronDown size={16} /></Button
					>
					{#if followPicker}
						<ProfilePicker
							title="Follow as…"
							right
							profiles={followers.map((p) => ({
								...p,
								current: p.username === shownAs,
								note: followStates?.[p.username] ? 'Following' : undefined
							}))}
							loading={!followStates}
							onpick={followAs}
							onclose={() => (followPicker = false)}
						/>
					{/if}
				</div>
			{/if}
			<Button size="sm" href={`/messages/${profile.username}`}>Message</Button>
			<Button
				size="sm"
				class="size-8"
				title="Report @{profile.username}"
				aria-label="Report @{profile.username}"
				onclick={() => openReport({ kind: 'profile', username: profile.username })}
				><Flag size={16} /></Button
			>
		</div>
	{/if}
</div>

{#if data.moderation}
	<ModerationControls
		username={profile.username}
		banned={data.moderation.banned}
		muted={data.moderation.muted}
		banReason={data.moderation.ban_reason}
		muteReason={data.moderation.mute_reason}
		bannedUntil={data.moderation.banned_until}
		mutedUntil={data.moderation.muted_until}
		identity={data.moderation.identity}
	/>
{/if}

<!-- tabs swap in place: switching doesn't add history entries to step back through -->
<nav class="mb-5 flex">
	<a
		class={tabClass(tab === 'posts')}
		href={withAs(`/@${profile.username}`)}
		data-sveltekit-noscroll
		data-sveltekit-replacestate
		aria-current={tab === 'posts' ? 'page' : undefined}>Posts</a
	>
	<a
		class={tabClass(tab === 'replies')}
		href={withAs(`/@${profile.username}?tab=replies`)}
		data-sveltekit-noscroll
		data-sveltekit-replacestate
		aria-current={tab === 'replies' ? 'page' : undefined}>Replies</a
	>
	<a
		class={tabClass(tab === 'regiorgs')}
		href={withAs(`/@${profile.username}?tab=regiorgs`)}
		data-sveltekit-noscroll
		data-sveltekit-replacestate
		aria-current={tab === 'regiorgs' ? 'page' : undefined}>Regiorgios</a
	>
	{#if $user}
		<!-- icon-only, like the composer's controls: opens the field below -->
		<button
			type="button"
			class="flex cursor-pointer items-center border-b-2 p-2.5 text-foreground {searching
				? 'border-accent'
				: 'border-transparent opacity-60 hover:opacity-100'}"
			title="Search @{profile.username}'s posts"
			aria-label="Search @{profile.username}'s posts and replies"
			aria-expanded={searching}
			onclick={toggleSearch}><SearchIcon size={20} /></button
		>
	{/if}
</nav>

{#if $user && searching}
	<!-- a GET form: the query is in the url (?q=), so back and a reload keep it. like the tabs it
		swaps the list in place instead of adding history entries -->
	<form
		class="mb-5 flex items-center gap-2.5 border-b border-foreground"
		action="/@{profile.username}"
		role="search"
		data-sveltekit-replacestate
		data-sveltekit-noscroll
		data-sveltekit-keepfocus
	>
		{#if actingAs()}
			<input type="hidden" name="as" value={actingAs()?.username} />
		{/if}
		<SearchIcon size={20} class="shrink-0 text-muted" />
		<input
			bind:this={searchInput}
			class="w-full bg-transparent py-2.5 outline-none [&::-webkit-search-cancel-button]:appearance-none"
			type="search"
			name="q"
			value={data.query}
			placeholder="Search @{profile.username}'s posts and replies"
			maxlength="64"
			autocomplete="off"
			aria-label="Search @{profile.username}'s posts and replies"
			onkeydown={(e) => {
				if (e.key === 'Escape' && !data.query) searchOpen = false;
			}}
		/>
		{#if data.query}
			<a
				class="group flex shrink-0 hover:no-underline"
				href={withAs(`/@${profile.username}`)}
				data-sveltekit-replacestate
				data-sveltekit-noscroll
				title="Clear search"
				aria-label="Clear search"><X size={20} class="text-muted group-hover:text-foreground" /></a
			>
		{:else}
			<button
				type="button"
				class="group flex shrink-0 cursor-pointer"
				title="Close search"
				aria-label="Close search"
				onclick={() => (searchOpen = false)}
				><X size={20} class="text-muted group-hover:text-foreground" /></button
			>
		{/if}
	</form>
{/if}

{#if pinned && !data.query}
	{#key pinned.id}
		<Post pinned post={pinned} onpostdeleted={() => (pinned = null)} />
	{/key}
{/if}
{#if data.posts.length === 0 && (!pinned || data.query)}
	<p class="text-center text-muted">
		{data.query && [...data.query].length < 3
			? 'Type at least 3 characters to search.'
			: data.query
			? `Nothing found for “${data.query}”.`
			: data.tab === 'replies'
			? 'No replies yet.'
			: data.tab === 'regiorgs'
			? 'No regiorgios yet.'
			: 'No posts yet.'}
	</p>
{/if}
{#key profile}
	<Posts
		source={data.source}
		next={data.next}
		showReplyTo={data.tab === 'replies' || !!data.query}
		posts={data.posts}
	/>
{/key}
