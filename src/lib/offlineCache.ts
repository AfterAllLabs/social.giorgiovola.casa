/**
 * The offline copies of what a signed-in reader has seen, shared by the service worker (which
 * fills and serves them, src/service-worker) and the page (which says whose they are and clears
 * them). Only web APIs here: the worker imports it too.
 *
 * The worker only saves anything while a session marker is set: the page writes it for the
 * signed-in profile and clears every copy when nobody is signed in or another account is.
 */

// bump when what's stored changes shape: the worker drops every cache of another format. static/
// offline.html looks for saved pages by name and key too
const FORMAT = 1;
export const OFFLINE_PREFIX = 'offline-';
const PREFIX = `${OFFLINE_PREFIX}v${FORMAT}-`;

/** API answers of the reading pages (network first). */
export const API_CACHE = `${PREFIX}api`;
/** Images of posts, avatars and link previews (cache first). */
export const MEDIA_CACHE = `${PREFIX}media`;
/** Whose copies these are. */
export const SESSION_CACHE = `${PREFIX}session`;
/** The HTML of the reading pages, one cache per build (it loads that build's scripts). */
export const PAGES_CACHE_PREFIX = `${PREFIX}pages-`;
export const isOfflineCache = (name: string) => name.startsWith(PREFIX);

/** Set by the worker on an answer that came from its copies. */
export const FROM_CACHE_HEADER = 'X-Offline-Cache';

const SESSION_KEY = '/__offline/session';

/** The account the copies belong to, and the profile in use (answers without X-Act-As). */
export type OfflineSession = { account: string; profile: string };

export async function readOfflineSession(): Promise<OfflineSession | null> {
	try {
		const res = await (await caches.open(SESSION_CACHE)).match(SESSION_KEY);
		const session = res ? ((await res.json()) as OfflineSession) : null;
		return session?.account && session.profile ? session : null;
	} catch {
		return null;
	}
}

export async function writeOfflineSession(session: OfflineSession) {
	const cache = await caches.open(SESSION_CACHE);
	await cache.put(
		SESSION_KEY,
		new Response(JSON.stringify(session), { headers: { 'Content-Type': 'application/json' } })
	);
}

/** Deletes every offline copy, of this format or an older one, and the marker. */
export async function clearOfflineCaches() {
	const names = await caches.keys();
	await Promise.all(names.filter((n) => n.startsWith(OFFLINE_PREFIX)).map((n) => caches.delete(n)));
}

/** The key an answer for `profile` is kept under: profiles never see each other's copies. */
export const offlineKey = (origin: string, profile: string, url: URL) =>
	`${origin}/__offline/${encodeURIComponent(profile)}${url.pathname}${url.search}`;
