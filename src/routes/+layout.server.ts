import type { LayoutServerLoad } from './$types';
import { apiGet } from '#lib/apiLoad.js';
import { userOf, type Me } from '#lib/me.js';
import type { SwitcherAccount } from '#lib/types.js';
import { readTimeCookies } from '#lib/time.svelte.js';
import type { GifConfig } from '#lib/klipy.js';
import type { MusicConfig } from '#lib/songs.js';
import { redirect } from '@sveltejs/kit';
import { isPublicPage } from '#lib/membersOnly.js';
import { rememberedFeed } from '#lib/feed.js';
import { activeProfiles, rememberedInbox } from '#lib/inbox.js';

export const load = (async ({ fetch, cookies, request, route, url, depends }) => {
	// creating or revoking a code changes the invites the profile menu offers
	depends('app:invites');
	// signed out is fine for /me and /auth/accounts: every page decides what that means for it
	const inboxScope = rememberedInbox(url, cookies);
	const [me, accounts, instance] = await Promise.all([
		fetch('/api/v1/me').then((res) => (res.ok ? (res.json() as Promise<Me>) : null)),
		fetch('/api/v1/auth/accounts').then(async (res) =>
			res.ok ? ((await res.json()) as { items: SwitcherAccount[] }).items : []
		),
		apiGet<{
			motd: string;
			gifs: GifConfig | null;
			members_only?: boolean;
			voice_notes?: { max_duration_ms: number } | null;
			music?: MusicConfig | null;
		}>(fetch, '/instance')
	]);
	// a members-only instance: signed-out visitors only see the login pages. The request hook
	// already redirects full page loads, this covers client-side navigation
	if (instance.members_only && !me && !isPublicPage(route.id)) redirect(303, '/login');
	return {
		user: me ? userOf(me) : null,
		role: me?.role ?? 'user',
		muted: me?.muted ?? false,
		muteReason: me?.mute_reason ?? null,
		// staff: the moderation item shows the reports waiting
		reportsCount: me?.open_reports ?? 0,
		// invites the account can still give: the profile menu offers to invite someone
		invitesAvailable: me?.invites?.available ?? 0,
		// the badge counts every profile of the account: the switcher already has their counts
		notisCount:
			inboxScope === 'all' && me
				? activeProfiles(accounts).reduce((n, p) => n + p.unread, 0)
				: me?.unread.notifications ?? 0,
		// notifications of every profile (the default) or only the profile in use (UI preference cookie)
		inboxAll: inboxScope === 'all',
		// reactions to your messages make a chat unread too
		messagesCount: (me?.unread.messages ?? 0) + (me?.unread.reactions ?? 0),
		accounts,
		motd: instance.motd,
		// signed out on a members-only instance the realtime stream answers 401: don't open it
		membersOnly: instance.members_only ?? false,
		// KLIPY's settings for the GIF pickers, null when GIFs are off
		gifs: instance.gifs ?? null,
		// null when the server can't process audio (no ffmpeg): no mic
		voiceNotes: instance.voice_notes ?? null,
		// songs and lyrics, null when songs are off: then no song UI at all
		music: instance.music ?? null,
		// the reader's zone and locale (UI preference cookies), so dates render as in the browser
		time: readTimeCookies(cookies, request.headers.get('accept-language')),
		// the home feed to open on (UI preference cookie, which the universal home load can't read)
		feed: rememberedFeed(url, cookies)
	};
}) satisfies LayoutServerLoad;
