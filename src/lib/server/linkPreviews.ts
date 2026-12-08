import { lookup as lookupCallback, type LookupAddress, type LookupOptions } from 'node:dns';
import { lookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import { Readable, pipeline } from 'node:stream';
import zlib from 'node:zlib';
import { eq, inArray, lt } from 'drizzle-orm';
import {
	FETCH_TIMEOUT_MS,
	MAX_IMAGE_BYTES,
	MAX_URL,
	checkUrlShape,
	fetchImage,
	fetchMeta,
	readCapped,
	sanitizeMeta,
	type Meta
} from '#lib/linkPreviewMeta.js';
import type { LinkPreview } from '#lib/types.js';
import { unwrapMarkdownImages } from '#lib/utils.js';
import { extractLinks } from '#lib/richText.js';
import { LINK_PREVIEWS, LINK_PREVIEWS_SECRET, LINK_PREVIEWS_URL, MUSIC } from '$app/env/private';
import { PUBLIC_URL } from '$app/env/public';
import { db, link_previews } from './db/index.js';
import { isDeezerTrackLink } from './music.js';
import {
	dropPreviewImage,
	isPreviewPath,
	previewPath,
	storePreviewImage,
	withPreviewLock
} from './previewImages.js';

// Previews of external links in posts: the Open Graph tags of the page, fetched server side (so
// readers never contact the site) and cached in link_previews. The page's image is downloaded the
// same way and stored by us, re-encoded (previewImages.ts).
// Reads never wait on the network: a URL without a fresh row is fetched in the background and
// shows up on the next load. Writing a post waits a little for its own link (see warmLinkPreview).
//
// LINK_PREVIEWS picks who downloads the pages and images: `local` (this server, which shows its IP address
// to every linked site), `remote` (the Cloudflare Worker in workers/link-preview, at
// LINK_PREVIEWS_URL, for instances whose address is hidden behind a proxy) or `off`.

const FRESH_MS = 7 * 24 * 60 * 60 * 1000;
// a page that had no preview (or was down) is retried sooner
const FAILED_FRESH_MS = 24 * 60 * 60 * 1000;
const MAX_CONCURRENT = 4;
// how long to stop calling the worker after it failed, so an outage or a wrong secret doesn't
// mean one failing request per link on every page load
const WORKER_BACKOFF_MS = 60 * 1000;
// rows nobody looked at for this long are deleted, with their image (a later view fetches again)
const FORGET_MS = 30 * 24 * 60 * 60 * 1000;
const SWEEP_MS = 6 * 60 * 60 * 1000;

/** Refuses an incomplete remote setup at startup instead of failing on every link later. */
export function checkLinkPreviewConfig() {
	if (LINK_PREVIEWS !== 'remote') return;
	if (!LINK_PREVIEWS_URL || !LINK_PREVIEWS_SECRET)
		throw new Error('LINK_PREVIEWS=remote needs LINK_PREVIEWS_URL and LINK_PREVIEWS_SECRET');
	let protocol = '';
	try {
		protocol = new URL(LINK_PREVIEWS_URL).protocol;
	} catch {
		// reported below
	}
	if (protocol !== 'https:' && protocol !== 'http:')
		throw new Error('LINK_PREVIEWS_URL must be an http(s) URL');
}

const ownHost = (() => {
	try {
		return PUBLIC_URL ? new URL(PUBLIC_URL).host.toLowerCase().replace(/\.$/, '') : null;
	} catch {
		return null;
	}
})();

/** The first external http(s) link of a post, or null. Links to this instance are left out. */
export function firstExternalLink(content: string): string | null {
	// a markdown image is shown as a plain link, so it is previewed like one
	// links glued to the text before them count too, the same ones a post shows (richText)
	for (const link of extractLinks(unwrapMarkdownImages(content))) {
		if (link.length > MAX_URL) continue;
		const url = new URL(link);
		if (url.host.toLowerCase().replace(/\.(?=:|$)/, '') === ownHost) continue;
		url.hash = '';
		return url.href;
	}
	return null;
}

/**
 * The link to preview: the first external one, except a Deezer track, which clients show as a
 * song card (linkedSongs.ts) and whose page and cover we don't download.
 */
function previewLink(content: string) {
	const url = firstExternalLink(content);
	return url && MUSIC && isDeezerTrackLink(url) ? null : url;
}

/** The preview of the first external link of each text (null when there's none, yet). */
export async function linkPreviews(contents: string[]): Promise<(LinkPreview | null)[]> {
	if (LINK_PREVIEWS === 'off') return contents.map(() => null);
	const urls = contents.map(previewLink);
	const unique = [...new Set(urls.filter((u): u is string => u !== null))];
	if (unique.length === 0) return urls.map(() => null);

	const rows = await db.select().from(link_previews).where(inArray(link_previews.url, unique));
	const byUrl = new Map(rows.map((r) => [r.url, r]));
	for (const url of unique) {
		const row = byUrl.get(url);
		if (!row || isStale(row)) void refresh(url);
	}
	return urls.map((url) => {
		const row = url ? byUrl.get(url) : undefined;
		return row ? toPreview(row) : null;
	});
}

/**
 * Fetches the preview of a post's link if it isn't cached, waiting at most `waitMs` so posting
 * stays quick on slow sites (the fetch goes on in the background).
 */
export async function warmLinkPreview(content: string, waitMs = 2500) {
	if (LINK_PREVIEWS === 'off') return;
	const url = previewLink(content);
	if (!url) return;
	const [row] = await db
		.select()
		.from(link_previews)
		.where(inArray(link_previews.url, [url]));
	if (row && !isStale(row)) return;
	await Promise.race([refresh(url), new Promise((resolve) => setTimeout(resolve, waitMs))]);
}

type Row = typeof link_previews.$inferSelect;

function isStale(row: Row) {
	const age = Date.now() - new Date(row.fetched_at).getTime();
	return age > (row.title ? FRESH_MS : FAILED_FRESH_MS);
}

function toPreview(row: Row): LinkPreview | null {
	if (!row.title) return null;
	return {
		url: row.url,
		title: row.title,
		description: row.description,
		// rows from before images were stored hold the site's URL: never sent, so no reader's
		// browser contacts the site. Absolute, like the https URL clients got before
		image: isPreviewPath(row.image) ? absolute(row.image) : null,
		site_name: row.site_name ?? new URL(row.url).hostname.replace(/^www\./, '')
	};
}

// one fetch per URL at a time, and only a few at once, so a timeline full of new links can't
// flood the server
const inFlight = new Map<string, Promise<void>>();
const MAX_QUEUED = 500;
let running = 0;
const queue: (() => void)[] = [];
let workerDownUntil = 0;

function refresh(url: string): Promise<void> {
	const pending = inFlight.get(url);
	if (pending) return pending;
	if (LINK_PREVIEWS === 'remote' && Date.now() < workerDownUntil) return Promise.resolve();
	// a backlog this long is hours of fetches: skip, no row is written so it's asked again later
	if (queue.length >= MAX_QUEUED) return Promise.resolve();
	const job = (async () => {
		if (running >= MAX_CONCURRENT) await new Promise<void>((resolve) => queue.push(resolve));
		running++;
		try {
			const meta = LINK_PREVIEWS === 'remote' ? await remoteMeta(url) : await localMeta(url);
			const [old] = await db
				.select({ image: link_previews.image })
				.from(link_previews)
				.where(eq(link_previews.url, url));
			const source = meta?.image ?? null;
			// held until the row is written, so the file can't be deleted in between
			const image = await withPreviewLock(source && previewPath(source), async () => {
				const image = source
					? await storePreviewImage(
							source,
							LINK_PREVIEWS === 'remote' ? remoteImage : localImage
					  ).catch((e) => {
							console.error('linkPreviews: storing the image failed', e);
							return null;
					  })
					: null;
				const values = {
					title: meta?.title ?? null,
					description: meta?.description ?? null,
					image,
					site_name: meta?.site_name ?? null,
					fetched_at: new Date()
				};
				await db
					.insert(link_previews)
					.values({ url, ...values })
					.onConflictDoUpdate({ target: link_previews.url, set: values });
				return image;
			});
			if (old?.image && old.image !== image) await dropPreviewImage(old.image);
		} catch (e) {
			console.error('linkPreviews: refresh failed', e);
		} finally {
			running--;
			queue.shift()?.();
			inFlight.delete(url);
		}
	})();
	inFlight.set(url, job);
	return job;
}

const userAgent = `Mozilla/5.0 (compatible; LinkPreview/1.0${
	ownHost ? `; +https://${ownHost}` : ''
})`;

const absolute = (path: string) => (PUBLIC_URL ? PUBLIC_URL.replace(/\/+$/, '') + path : path);

/** Downloads the page from this server: every hop must resolve to public addresses only. */
function localMeta(url: string): Promise<Meta | null> {
	return fetchMeta(url, { check: assertPublic, userAgent, fetch: pinnedFetch }).catch(() => null);
}

/** Downloads the page's image from this server, with the same checks as the page. */
async function localImage(source: string) {
	return (
		(await fetchImage(source, { check: assertPublic, userAgent, fetch: pinnedFetch }))?.bytes ??
		null
	);
}

/**
 * Asks the worker for the image's bytes (GET <LINK_PREVIEWS_URL>/image?url=), so the site sees a
 * Cloudflare address. The worker only downloads; storePreviewImage decodes and re-encodes here.
 * Null for no image: a worker from before this endpoint answered JSON, which isn't an image either.
 */
async function remoteImage(source: string) {
	const endpoint = new URL(LINK_PREVIEWS_URL);
	endpoint.pathname = endpoint.pathname.replace(/\/+$/, '') + '/image';
	endpoint.searchParams.set('url', source);
	const res = await fetch(endpoint, {
		headers: { authorization: `Bearer ${LINK_PREVIEWS_SECRET}`, accept: 'image/*' },
		signal: AbortSignal.timeout(FETCH_TIMEOUT_MS + 3000)
	});
	if (!res.ok) {
		await res.body?.cancel();
		return null;
	}
	return readCapped(res, MAX_IMAGE_BYTES);
}

/** Deletes rows nobody asked for in FORGET_MS, and the images no other row uses. */
async function sweep() {
	const old = await db
		.delete(link_previews)
		.where(lt(link_previews.fetched_at, new Date(Date.now() - FORGET_MS)))
		.returning({ image: link_previews.image });
	for (const image of new Set(old.map((r) => r.image))) await dropPreviewImage(image);
}

// also with LINK_PREVIEWS=off, which leaves the rows of before
setInterval(() => {
	sweep().catch((e) => console.error('linkPreviews: sweep failed', e));
}, SWEEP_MS).unref?.();

/**
 * Asks the worker (workers/link-preview) for the page's tags, so the linked site sees a
 * Cloudflare address instead of this server's. A page without a preview is `null`; a worker that
 * can't be reached or refuses the secret throws, so no row is written and the link is retried
 * once the worker is back instead of being cached as a failure for a day.
 */
async function remoteMeta(url: string): Promise<Meta | null> {
	try {
		const endpoint = new URL(LINK_PREVIEWS_URL);
		endpoint.searchParams.set('url', url);
		const res = await fetch(endpoint, {
			headers: { authorization: `Bearer ${LINK_PREVIEWS_SECRET}`, accept: 'application/json' },
			// the worker has FETCH_TIMEOUT_MS for the site, plus the round trip
			signal: AbortSignal.timeout(FETCH_TIMEOUT_MS + 3000)
		});
		// a link the worker refuses (such as one on another port) has no preview: it isn't a
		// reason to stop calling the worker for every other link
		if (res.status === 400) {
			await res.body?.cancel();
			return null;
		}
		if (!res.ok) {
			await res.body?.cancel();
			throw new Error(`worker answered ${res.status}`);
		}
		const body = (await res.json()) as { meta?: unknown } | null;
		return sanitizeMeta(body?.meta);
	} catch (e) {
		workerDownUntil = Date.now() + WORKER_BACKOFF_MS;
		throw e;
	}
}

// --- SSRF guard: only public hosts on the default ports ---

async function assertPublic(url: URL) {
	checkUrlShape(url);
	const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
	if (host.toLowerCase() === ownHost?.split(':')[0]) throw new Error('own host');
	const addresses = isIP(host)
		? [host]
		: (await lookup(host, { all: true, verbatim: true })).map((a) => a.address);
	if (addresses.length === 0 || addresses.some(isPrivate)) throw new Error('private address');
}

/**
 * The address lookup of pinnedFetch: refuses a host with any private address. assertPublic already
 * looked, but a host with a short TTL can answer differently the second time (DNS rebinding), so
 * the addresses actually connected to are checked again here. IP literals skip the lookup, and
 * assertPublic has checked those.
 */
function publicLookup(
	hostname: string,
	options: LookupOptions,
	callback: (err: Error | null, address?: string | LookupAddress[], family?: number) => void
) {
	lookupCallback(hostname, { ...options, all: true, verbatim: true }, (err, addresses) => {
		if (err) return callback(err);
		const list = addresses as unknown as LookupAddress[];
		if (list.length === 0 || list.some((a) => isPrivate(a.address)))
			return callback(new Error('private address'));
		if (options.all) callback(null, list);
		else callback(null, list[0].address, list[0].family);
	});
}

/**
 * fetch for LINK_PREVIEWS=local, made with node:http(s) so the addresses it connects to go through
 * publicLookup (fetch has no way to check them). Redirects aren't followed, like fetch with
 * redirect: 'manual'; compressed bodies are decoded.
 */
function pinnedFetch(
	url: URL,
	init: { signal: AbortSignal; headers: Record<string, string> }
): Promise<Response> {
	const client = url.protocol === 'https:' ? https : http;
	return new Promise((resolve, reject) => {
		const req = client.request(
			url,
			{
				method: 'GET',
				headers: { ...init.headers, 'accept-encoding': 'gzip, deflate, br' },
				lookup: publicLookup as never,
				signal: init.signal,
				agent: false
			},
			(res) => {
				const headers = new Headers();
				for (let i = 0; i + 1 < res.rawHeaders.length; i += 2)
					headers.append(res.rawHeaders[i], res.rawHeaders[i + 1]);
				const encoding = (headers.get('content-encoding') ?? '').trim().toLowerCase();
				const decoder =
					encoding === 'gzip' || encoding === 'x-gzip'
						? zlib.createGunzip()
						: encoding === 'deflate'
						? zlib.createInflate()
						: encoding === 'br'
						? zlib.createBrotliDecompress()
						: null;
				let body: Readable = res;
				if (decoder) {
					headers.delete('content-encoding');
					headers.delete('content-length');
					body = pipeline(res, decoder, () => {});
				}
				const status = res.statusCode ?? 0;
				try {
					const stream =
						status === 204 || status === 304 ? null : (Readable.toWeb(body) as ReadableStream);
					resolve(new Response(stream, { status, headers }));
				} catch (e) {
					// a status Response doesn't allow
					res.destroy();
					reject(e);
				}
			}
		);
		req.on('error', reject);
		req.end();
	});
}

function ipv4Private(ip: string) {
	const [a, b] = ip.split('.').map(Number);
	return (
		a === 0 ||
		a === 10 ||
		a === 127 ||
		(a === 100 && b >= 64 && b <= 127) ||
		(a === 169 && b === 254) ||
		(a === 172 && b >= 16 && b <= 31) ||
		(a === 192 && b === 168) ||
		(a === 192 && b === 0) ||
		(a === 198 && (b === 18 || b === 19)) ||
		a >= 224
	);
}

/** The 8 groups of an IPv6 address as numbers (with an embedded IPv4 tail converted). */
function ipv6Groups(ip: string) {
	let s = ip.toLowerCase().split('%')[0];
	const v4 = s.match(/(\d+\.\d+\.\d+\.\d+)$/);
	if (v4) {
		const [a, b, c, d] = v4[1].split('.').map(Number);
		s = s.slice(0, -v4[1].length) + ((a << 8) | b).toString(16) + ':' + ((c << 8) | d).toString(16);
	}
	const [left, right] = s.split('::');
	const l = left ? left.split(':') : [];
	const r = right !== undefined && right ? right.split(':') : [];
	const fill = s.includes('::') ? Array(8 - l.length - r.length).fill('0') : [];
	return [...l, ...fill, ...r].map((g) => parseInt(g || '0', 16));
}

function isPrivate(ip: string) {
	const kind = isIP(ip);
	if (kind === 4) return ipv4Private(ip);
	if (kind !== 6) return true;
	const g = ipv6Groups(ip);
	if (g.length !== 8 || g.some((n) => Number.isNaN(n))) return true;
	const toV4 = (hi: number, lo: number) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
	// ::ffff:a.b.c.d (mapped) and 64:ff9b::a.b.c.d (NAT64) reach IPv4 addresses
	if (g.slice(0, 5).every((n) => n === 0) && g[5] === 0xffff) return ipv4Private(toV4(g[6], g[7]));
	// ::ffff:0:a.b.c.d (translated) too
	if (g.slice(0, 4).every((n) => n === 0) && g[4] === 0xffff && g[5] === 0)
		return ipv4Private(toV4(g[6], g[7]));
	if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((n) => n === 0))
		return ipv4Private(toV4(g[6], g[7]));
	// local-use NAT64 (64:ff9b:1::/48) can translate to anything
	if (g[0] === 0x64 && g[1] === 0xff9b && g[2] === 1) return true;
	// ::, ::1 and the deprecated IPv4-compatible range
	if (g.slice(0, 6).every((n) => n === 0)) return true;
	return (
		(g[0] & 0xfe00) === 0xfc00 || // unique local
		(g[0] & 0xffc0) === 0xfe80 || // link local
		(g[0] & 0xffc0) === 0xfec0 || // site local (deprecated)
		(g[0] === 0x100 && g[1] === 0 && g[2] === 0 && g[3] === 0) || // discard
		(g[0] & 0xff00) === 0xff00 || // multicast
		g[0] === 0x2002 || // 6to4, may wrap a private IPv4
		(g[0] === 0x2001 && g[1] === 0) || // Teredo
		(g[0] === 0x2001 && g[1] === 0xdb8) // documentation
	);
}
