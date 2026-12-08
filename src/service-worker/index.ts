import { self } from '$app/service-worker';
import { version } from '$app/env';
import { immutable } from '$app/manifest';
import {
	API_CACHE,
	FROM_CACHE_HEADER,
	MEDIA_CACHE,
	OFFLINE_PREFIX,
	PAGES_CACHE_PREFIX,
	isOfflineCache,
	offlineKey,
	readOfflineSession,
	type OfflineSession
} from '#lib/offlineCache.js';

// The worker makes the app installable, keeps the build assets close, and lets a signed-in reader
// open what they have already seen while offline: the reading pages' HTML and API answers are
// network first with a saved copy to fall back on, and their images are saved as they load. The
// copies are personal: they are only kept while the page has set a session marker (signed in),
// are keyed by profile, and the page deletes them all on logout or when another account signs in
// (#lib/offlineCache.ts, #lib/offline.svelte.ts). Signed out, nothing is kept and a navigation
// that can't reach the server shows the offline page. Writes always go to the network.

const BUILD_PREFIX = 'cache-';
const CACHE = `${BUILD_PREFIX}${version}`;
const PAGES_CACHE = `${PAGES_CACHE_PREFIX}${version}`;
const OFFLINE = '/offline.html';
// build paths come without the leading slash
const abs = (path: string) => (path.startsWith('/') ? path : `/${path}`);
const IMMUTABLE = new Set(immutable.map((f) => abs(f.path)));
const PRECACHE = [OFFLINE, '/Logo.png', '/icons/icon-192.png', '/icons/icon-512.png', ...IMMUTABLE];

// how much is kept offline, oldest saved going first, and for how long
const LIMITS: Record<string, number> = { [API_CACHE]: 400, [MEDIA_CACHE]: 200, [PAGES_CACHE]: 60 };
const MAX_AGE = 7 * 24 * 60 * 60_000;
const STORED_HEADER = 'X-Offline-Stored';

// the reading pages (the ones with universal loads, see #lib/pageCache.ts) and the API reads they
// and their lists make. never the realtime stream, auth or anything about chats and settings
const READING_PAGES = [
	/^\/$/,
	/^\/notifications$/,
	/^\/search$/,
	/^\/hashtag\/[^/]+$/,
	/^\/@[^/]+$/,
	/^\/@[^/]+\/\d+$/
];
const API_READS = [
	/^\/api\/v1\/(me|me\/following|instance)$/,
	/^\/api\/v1\/timeline(\/pinned)?$/,
	/^\/api\/v1\/users\/[^/]+(\/(posts|pinned))?$/,
	/^\/api\/v1\/posts\/\d+(\/(ancestors|replies))?$/,
	/^\/api\/v1\/hashtags\/[^/]+(\/posts)?$/,
	/^\/api\/v1\/notifications(\/grouped)?$/,
	/^\/api\/v1\/search(\/posts)?$/
];
// images seen in posts, avatars and link previews. not dm-uploads: chats aren't kept
const MEDIA = /^\/(uploads|avatar|avatars|previews)\//;
const ACT_AS_HEADER = 'X-Act-As';

self.addEventListener('install', (event) => {
	event.waitUntil(
		caches
			.open(CACHE)
			.then((cache) => cache.addAll(PRECACHE))
			.then(() => self.skipWaiting())
	);
});

self.addEventListener('activate', (event) => {
	event.waitUntil(
		(async () => {
			const names = await caches.keys();
			// the previous version's build cache stays (keys come oldest first): tabs still running that
			// build lazy-load its pages from it, as the server only has the new build's files
			const builds = names.filter((k) => k.startsWith(BUILD_PREFIX));
			const kept = new Set([CACHE, ...builds.filter((k) => k !== CACHE).slice(-1)]);
			const keptVersions = new Set([...kept].map((k) => k.slice(BUILD_PREFIX.length)));
			const stale = names.filter(
				(k) =>
					(k.startsWith(BUILD_PREFIX) && !kept.has(k)) ||
					// offline copies of another format
					(k.startsWith(OFFLINE_PREFIX) && !isOfflineCache(k)) ||
					// saved pages load their build's scripts: only while that build is still here
					(k.startsWith(PAGES_CACHE_PREFIX) &&
						!keptVersions.has(k.slice(PAGES_CACHE_PREFIX.length)))
			);
			await Promise.all(stale.map((k) => caches.delete(k)));
			await self.clients.claim();
		})()
	);
});

self.addEventListener('fetch', (event) => {
	const { request } = event;
	if (request.method !== 'GET') return;

	const url = new URL(request.url);
	if (url.origin !== self.location.origin) return;

	if (url.pathname.startsWith('/api/')) {
		// everything else, the SSE stream included, always goes to the network
		if (API_READS.some((r) => r.test(url.pathname))) event.respondWith(apiRead(event, url));
		return;
	}

	if (request.mode === 'navigate') {
		event.respondWith(navigate(event, url));
		return;
	}

	// build assets are content hashed, so a cached copy is always valid. an older build's are looked
	// up too: they're in the previous version's cache
	if (
		IMMUTABLE.has(url.pathname) ||
		PRECACHE.includes(url.pathname) ||
		url.pathname.startsWith('/_app/immutable/')
	) {
		event.respondWith(caches.match(request).then((cached) => cached ?? fetch(request)));
		return;
	}

	// not audio or video: those come in ranges
	if (request.destination === 'image' && MEDIA.test(url.pathname))
		event.respondWith(media(event, url));
});

/** A reading page's API answer: the network's, else the saved one. */
async function apiRead(event: FetchEvent, url: URL): Promise<Response> {
	const { request } = event;
	const session = await readOfflineSession();
	const profile = request.headers.get(ACT_AS_HEADER)?.toLowerCase() ?? session?.profile;
	const key = session && profile ? offlineKey(self.location.origin, profile, url) : null;
	try {
		const res = await fetch(request);
		if (key && session && res.status === 200)
			event.waitUntil(store(API_CACHE, key, res.clone(), session));
		return res;
	} catch {
		return (key && (await lookup([API_CACHE], key))) || notSaved();
	}
}

/** A page: the network's, else the reading page's saved HTML, else the offline page. */
async function navigate(event: FetchEvent, url: URL): Promise<Response> {
	const { request } = event;
	const reading = READING_PAGES.some((r) => r.test(url.pathname));
	const session = reading ? await readOfflineSession() : null;
	const key = session ? offlineKey(self.location.origin, session.profile, url) : null;
	try {
		const res = await fetch(request);
		// a redirect (the login page, a renamed profile) isn't the page
		if (
			key &&
			session &&
			res.status === 200 &&
			!res.redirected &&
			res.headers.get('Content-Type')?.startsWith('text/html')
		)
			event.waitUntil(store(PAGES_CACHE, key, res.clone(), session));
		return res;
	} catch {
		if (key) {
			// this build's copies first, then the previous one's (its scripts are still cached)
			const pages = (await caches.keys()).filter((k) => k.startsWith(PAGES_CACHE_PREFIX));
			const hit = await lookup(pages.reverse(), key);
			if (hit) return hit;
		}
		return (await caches.match(OFFLINE)) ?? Response.error();
	}
}

/** An image: the saved copy, else the network's (saved while signed in). */
async function media(event: FetchEvent, url: URL): Promise<Response> {
	const key = url.href;
	// saved copies only for whoever is signed in: the marker goes when they sign out, and the
	// copies may not have been cleared yet
	const session = await readOfflineSession();
	const hit = session && (await lookup([MEDIA_CACHE], key));
	if (hit) return hit;
	const res = await fetch(event.request);
	// no-store: the server says it mustn't be kept
	if (session && res.status === 200 && !/no-store/i.test(res.headers.get('Cache-Control') ?? ''))
		event.waitUntil(store(MEDIA_CACHE, key, res.clone(), session));
	return res;
}

/** An API read that isn't saved: the API's error shape, so the page shows it like any other. */
const notSaved = () =>
	new Response(
		JSON.stringify({
			error: self.navigator.onLine
				? "Couldn't reach the server, and this hasn't been saved for offline reading."
				: "You're offline, and this hasn't been saved for offline reading."
		}),
		{
			status: 503,
			headers: { 'Content-Type': 'application/json', [FROM_CACHE_HEADER]: 'miss' }
		}
	);

async function store(name: string, key: string, res: Response, session: OfflineSession) {
	const body = await res.blob();
	// the page may have signed out or switched while this loaded: the marker is gone or another
	// one, and the copy would belong to nobody
	const now = await readOfflineSession();
	if (now?.account !== session.account || now.profile !== session.profile) return;
	const headers = new Headers(res.headers);
	headers.set(STORED_HEADER, String(Date.now()));
	const cache = await caches.open(name);
	// put again at the end, so trimming drops the ones saved longest ago
	await cache.delete(key);
	await cache.put(
		key,
		new Response(body, { status: res.status, statusText: res.statusText, headers })
	);
	await trim(name);
}

/** The first fresh copy of `key` in the caches `names`, marked as coming from them. */
async function lookup(names: string[], key: string): Promise<Response | null> {
	for (const name of names) {
		if (!(await caches.has(name))) continue;
		const cache = await caches.open(name);
		const hit = await cache.match(key);
		if (!hit) continue;
		const at = Number(hit.headers.get(STORED_HEADER));
		if (!at || Date.now() - at > MAX_AGE) {
			await cache.delete(key);
			continue;
		}
		const headers = new Headers(hit.headers);
		headers.set(FROM_CACHE_HEADER, '1');
		return new Response(hit.body, { status: hit.status, statusText: hit.statusText, headers });
	}
	return null;
}

// listing a cache's keys on every save would be wasteful: at most every 30s per cache
const TRIM_EVERY = 30_000;
const trimmed = new Map<string, number>();

async function trim(name: string) {
	const limit = LIMITS[name];
	if (!limit || Date.now() - (trimmed.get(name) ?? 0) < TRIM_EVERY) return;
	trimmed.set(name, Date.now());
	const cache = await caches.open(name);
	const keys = await cache.keys();
	await Promise.all(keys.slice(0, Math.max(0, keys.length - limit)).map((k) => cache.delete(k)));
}

type PushPayload = { title: string; body: string; url: string; tag?: string; image?: string };

self.addEventListener('push', (event) => {
	let data: PushPayload;
	try {
		data = event.data!.json();
	} catch {
		return;
	}

	event.waitUntil(
		(async () => {
			// always show it: Safari revokes the subscription after a few pushes that show nothing, and
			// the focused page may be signed in as another profile than the one it is for. When the
			// app is in front it only shows up quietly, the page already has its badge
			const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
			const inFront = windows.some((w) => w.visibilityState === 'visible' && w.focused);

			await self.registration.showNotification(data.title, {
				body: data.body,
				icon: '/icons/icon-192.png',
				tag: data.tag,
				silent: inFront,
				// `image` and `renotify` are missing from the bundled lib types
				...({ renotify: !!data.tag && !inFront, image: data.image } as object),
				data: { url: data.url }
			});
		})()
	);
});

self.addEventListener('notificationclick', (event) => {
	event.notification.close();

	// only ever open pages of this app
	let target = new URL('/notifications', self.location.origin);
	try {
		const url = new URL(event.notification.data?.url ?? '', self.location.origin);
		if (url.origin === self.location.origin) target = url;
	} catch {
		// keep the notifications page
	}

	event.waitUntil(
		(async () => {
			const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
			const open = windows.find((w) => new URL(w.url).origin === self.location.origin);
			if (open) {
				await open.focus();
				await open.navigate(target.href).catch(() => {});
			} else {
				await self.clients.openWindow(target.href);
			}
		})()
	);
});
