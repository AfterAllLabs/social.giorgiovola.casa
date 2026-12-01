import { version } from '$app/env';
import { LYRICS, MUSIC } from '$app/env/private';
import { PUBLIC_URL } from '$app/env/public';
import { MAX_IMAGE_BYTES, readCapped } from '#lib/linkPreviewMeta.js';
import type { Song } from '#lib/types.js';
import { eq, inArray, lt, sql } from 'drizzle-orm';
import { ApiError, fail, rateLimit, type Page } from './api.js';
import { LRU } from './cache.js';
import { limitConcurrency } from './concurrency.js';
import { db, songs } from './db/index.js';
import {
	previewPath,
	removePreviewImage,
	storePreviewImage,
	withPreviewLock
} from './previewImages.js';

/**
 * Songs come from Deezer (https://developers.deezer.com/api/simpleapi: no key for catalogue reads).
 * Browsers can't call it (no CORS), so search and lookups go through this server, which also keeps
 * readers' and authors' addresses and queries away from Deezer. What it gives us:
 *
 * - metadata (title, artist, album, duration, isrc), cached in `songs` for a week;
 * - the cover, copied through previewImages.ts to our own storage, so a post keeps its cover and
 *   viewers never load anything from dzcdn.net;
 * - a 30 second MP3 preview, whose URL is signed and expires after about 15 minutes. It is kept
 *   in `songs` only to answer the next play, and never copied into a post.
 *
 * A post, message or profile stores a snapshot of the track (`Song`), built here from the track id
 * the client sends: nobody can post a made-up title or cover.
 */

// ---------------------------------------------------------------------------------------------
// configuration

/** What clients need to know about songs, null when they are off on this instance. */
export function musicConfig() {
	if (!MUSIC) return null;
	return { provider: 'deezer' as const, previews: true, lyrics: LYRICS };
}

/** Whether lyrics lookups are on (they need songs). */
export const lyricsEnabled = () => MUSIC && LYRICS;

/** A 403 when songs are off. */
export function requireMusic() {
	if (!MUSIC) fail(403, 'Songs are turned off on this instance');
}

/** Who we are to Deezer and LRCLIB: the app and where to reach it, nothing about its users. */
export const userAgent = `social-instance/${version}${
	PUBLIC_URL ? ` (+${PUBLIC_URL.replace(/\/+$/, '')})` : ''
}`;

// ---------------------------------------------------------------------------------------------
// the Deezer client

const API = 'https://api.deezer.com';
const TIMEOUT_MS = 8000;
// previews only come from here (it is also the CSP media-src of vite.config.ts): any other host
// is treated as no preview
const PREVIEW_HOST = 'cdnt-preview.dzcdn.net';
const COVER_HOST = 'cdn-images.dzcdn.net';
const COVER_SIZE = '500x500-000000-80-0-0';

// Deezer allows ~50 requests per 5 seconds for the whole instance: a few at a time, and a stop
// after it said "quota" so everyone isn't failing one by one
const MAX_CONCURRENT = 4;
const QUOTA_BACKOFF_MS = 5000;
const queue = limitConcurrency(MAX_CONCURRENT);
let quotaUntil = 0;

function unavailable(): never {
	fail(503, 'Music is unavailable right now, try again in a moment', { 'Retry-After': '5' });
}

/**
 * One GET to Deezer. Answers the parsed JSON, or null when Deezer has nothing at that address
 * (it answers 200 with `{ error: { code: 800 } }`). Quota and outages are a 503.
 */
async function deezer(path: string, params: Record<string, string | number> = {}) {
	if (Date.now() < quotaUntil) unavailable();
	const url = new URL(API + path);
	for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
	let body: unknown;
	try {
		const res = await queue(() =>
			fetch(url, {
				headers: { accept: 'application/json', 'user-agent': userAgent },
				signal: AbortSignal.timeout(TIMEOUT_MS)
			})
		);
		if (res.status === 429) {
			quotaUntil = Date.now() + QUOTA_BACKOFF_MS;
			await res.body?.cancel();
			unavailable();
		}
		if (!res.ok) {
			await res.body?.cancel();
			unavailable();
		}
		body = await res.json();
	} catch (e) {
		if (e instanceof ApiError) throw e;
		console.error('music: deezer request failed', path, e);
		unavailable();
	}
	const error = (body as { error?: { code?: number; type?: string; message?: string } } | null)
		?.error;
	if (!error) return body;
	// 4: quota exceeded, 800: no data (an id that doesn't exist), 600: the query was refused
	if (error.code === 4) {
		quotaUntil = Date.now() + QUOTA_BACKOFF_MS;
		console.error('music: deezer quota exceeded');
		unavailable();
	}
	if (error.code === 800 || error.code === 600) return null;
	console.error('music: deezer error', path, error);
	unavailable();
}

/** What we keep of a Deezer track. */
type Track = {
	id: number;
	title: string;
	artist: string;
	album: string | null;
	duration_ms: number;
	explicit: boolean;
	isrc: string | null;
	/** Deezer's id of the cover image, null when there is none */
	cover_id: string | null;
	preview: { url: string; expires: Date } | null;
};

const MAX_TEXT = 300;
/* eslint-disable no-control-regex */
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;
const HAS_CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
/* eslint-enable no-control-regex */

const text = (raw: unknown): string =>
	typeof raw === 'string'
		? raw.replace(CONTROL, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT)
		: '';

/** A Deezer track id from user input, null when it isn't one. */
export function parseTrackId(raw: unknown): number | null {
	const value = typeof raw === 'number' ? String(raw) : raw;
	if (typeof value !== 'string' || !/^[1-9]\d{0,11}$/.test(value)) return null;
	return Number(value);
}

/** The expiry of a signed preview URL (`hdnea=exp=<unix seconds>~…`), a short guess without one. */
function previewOf(raw: unknown): Track['preview'] {
	if (typeof raw !== 'string' || !raw) return null;
	let url: URL;
	try {
		url = new URL(raw);
	} catch {
		return null;
	}
	if (url.protocol !== 'https:' || url.hostname !== PREVIEW_HOST || url.username || url.password)
		return null;
	const exp = /[?&]hdnea=exp=(\d{9,11})/.exec(raw)?.[1];
	return {
		url: url.href,
		expires: exp ? new Date(Number(exp) * 1000) : new Date(Date.now() + 10 * 60_000)
	};
}

/** A track as Deezer's JSON has it (search results and /track/:id), null when it is unusable. */
function toTrack(raw: unknown): Track | null {
	if (!raw || typeof raw !== 'object') return null;
	// Deezer's JSON: every field is checked below
	const t = raw as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
	const id = parseTrackId(t.id);
	const title = text(t.title);
	const artist = text(t.artist?.name);
	if (id === null || !title || !artist) return null;
	const seconds = Number(t.duration);
	const cover = [t.album?.md5_image, t.md5_image].find(
		(md5) => typeof md5 === 'string' && /^[0-9a-f]{32}$/.test(md5)
	);
	return {
		id,
		title,
		artist,
		album: text(t.album?.title) || null,
		duration_ms: Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1000) : 0,
		explicit: t.explicit_lyrics === true,
		isrc:
			typeof t.isrc === 'string' && /^[A-Za-z0-9]{12}$/.test(t.isrc) ? t.isrc.toUpperCase() : null,
		cover_id: cover ?? null,
		preview: previewOf(t.preview)
	};
}

// ---------------------------------------------------------------------------------------------
// covers

const coverSource = (coverId: string) => `deezer-cover:${coverId}`;

// the covers known to be stored, so a search doesn't ask the storage about each of them again
const stored = new LRU<true>(5000);
const copying = new Map<string, Promise<string | null>>();
const copyCover = limitConcurrency(6);

async function downloadCover(source: string): Promise<Uint8Array | null> {
	const coverId = source.slice('deezer-cover:'.length);
	if (!/^[0-9a-f]{32}$/.test(coverId)) return null;
	const res = await fetch(`https://${COVER_HOST}/images/cover/${coverId}/${COVER_SIZE}.jpg`, {
		headers: { 'user-agent': userAgent, accept: 'image/*' },
		redirect: 'manual',
		signal: AbortSignal.timeout(TIMEOUT_MS)
	});
	if (!res.ok) {
		await res.body?.cancel();
		return null;
	}
	return readCapped(res, MAX_IMAGE_BYTES);
}

/**
 * Our copy of a cover (`/previews/<hash>.webp`): stored now if it isn't yet. Null when Deezer has
 * no usable image. A copy already in flight is shared.
 */
function ensureCover(coverId: string): Promise<string | null> {
	const source = coverSource(coverId);
	if (stored.get(coverId)) return Promise.resolve(previewPath(source));
	const pending = copying.get(coverId);
	if (pending) return pending;
	const job = copyCover(() =>
		withPreviewLock(previewPath(source), () => storePreviewImage(source, downloadCover))
	)
		.then((path) => {
			if (path) stored.set(coverId, true);
			return path;
		})
		.catch((e) => {
			console.error('music: storing a cover failed', e);
			return null;
		})
		.finally(() => copying.delete(coverId));
	copying.set(coverId, job);
	return job;
}

const sleep = <T>(ms: number, value: T) =>
	new Promise<T>((resolve) => setTimeout(() => resolve(value), ms).unref?.());

// ---------------------------------------------------------------------------------------------
// the cache: `songs` rows

type Row = typeof songs.$inferSelect;

// metadata is looked up again after a week; rows nobody used in a month are deleted
const FRESH_MS = 7 * 24 * 60 * 60 * 1000;
const FORGET_MS = 30 * 24 * 60 * 60 * 1000;
const SWEEP_MS = 6 * 60 * 60 * 1000;
// without a preview Deezer says so with an empty URL: asked again after this
const NO_PREVIEW_MS = 6 * 60 * 60 * 1000;

export const trackUrl = (id: number | string) => `https://www.deezer.com/track/${id}`;

/** The snapshot a post stores of a cached track. */
export function toSong(row: Row): Song {
	return {
		provider: 'deezer',
		id: String(row.deezer_id),
		title: row.title,
		artist: row.artist,
		album: row.album,
		duration_ms: row.duration_ms,
		explicit: row.explicit,
		cover: row.cover,
		url: trackUrl(row.deezer_id),
		isrc: row.isrc
	};
}

/** What the picker lists: a song, and whether it has a preview to play. */
export type SongResult = Song & { has_preview: boolean };

/** Writes tracks (and their covers) to the cache, keeping the lyrics already there. */
async function save(tracks: Track[], covers: Map<string, string | null>) {
	if (tracks.length === 0) return;
	await db
		.insert(songs)
		.values(
			tracks.map((t) => ({
				deezer_id: t.id,
				title: t.title,
				artist: t.artist,
				album: t.album,
				duration_ms: t.duration_ms,
				explicit: t.explicit,
				cover: (t.cover_id && covers.get(t.cover_id)) || null,
				isrc: t.isrc,
				preview_url: t.preview?.url ?? null,
				preview_expires_at: t.preview?.expires ?? new Date(Date.now() + NO_PREVIEW_MS)
			}))
		)
		.onConflictDoUpdate({
			target: songs.deezer_id,
			set: {
				title: sql`excluded.title`,
				artist: sql`excluded.artist`,
				album: sql`excluded.album`,
				duration_ms: sql`excluded.duration_ms`,
				explicit: sql`excluded.explicit`,
				// a cover that could not be copied this time keeps the one it had
				cover: sql`COALESCE(excluded.cover, ${songs.cover})`,
				isrc: sql`excluded.isrc`,
				preview_url: sql`excluded.preview_url`,
				preview_expires_at: sql`excluded.preview_expires_at`,
				fetched_at: sql`NOW()`
			}
		});
}

// ids Deezer doesn't know, so a wrong link or id isn't looked up again for a while
const missing = new LRU<number>(1000);
const MISSING_MS = 10 * 60_000;

/** The track from Deezer, cached with its cover. Null when it doesn't exist. */
async function fetchTrack(id: number): Promise<Row | null> {
	const at = missing.get(String(id));
	if (at && Date.now() - at < MISSING_MS) return null;
	const track = toTrack(await deezer(`/track/${id}`));
	if (!track || track.id !== id) {
		missing.set(String(id), Date.now());
		return null;
	}
	const covers = new Map<string, string | null>();
	if (track.cover_id) covers.set(track.cover_id, await ensureCover(track.cover_id));
	await save([track], covers);
	const [row] = await db.select().from(songs).where(eq(songs.deezer_id, id));
	return row ?? null;
}

/**
 * A track by Deezer id: from the cache while it is fresh, else from Deezer (the cached row is
 * still good when Deezer is down). Null when the track doesn't exist.
 */
export async function getTrack(id: number): Promise<Row | null> {
	const [row] = await db.select().from(songs).where(eq(songs.deezer_id, id));
	if (row && Date.now() - row.fetched_at.getTime() < FRESH_MS) return row;
	try {
		return await fetchTrack(id);
	} catch (e) {
		if (row) return row;
		throw e;
	}
}

/** The track as clients list it (the lookup endpoints). */
export const toResult = (row: Row): SongResult => ({
	...toSong(row),
	has_preview: hasPreview(row)
});

// Deezer gave no preview URL for the track when the row was written: the button isn't shown
const hasPreview = (row: Row) => row.preview_url !== null;

/**
 * A preview URL that is good for a while longer, null when the track has none. Looked up again
 * on Deezer once the cached one is about to expire.
 */
export async function freshPreview(id: number): Promise<string | null> {
	const [row] = await db.select().from(songs).where(eq(songs.deezer_id, id));
	const now = Date.now();
	if (row?.preview_expires_at && row.preview_expires_at.getTime() > now + 60_000)
		return row.preview_url;
	const track = toTrack(await deezer(`/track/${id}`));
	if (!track || track.id !== id) return null;
	const covers = new Map<string, string | null>();
	if (track.cover_id && !row?.cover) covers.set(track.cover_id, await ensureCover(track.cover_id));
	await save([track], covers);
	return track.preview?.url ?? null;
}

// ---------------------------------------------------------------------------------------------
// search

const SEARCH_TTL_MS = 10 * 60_000;
const MAX_QUERY = 100;
// how long a search waits for covers it hasn't stored yet; the rest show up on the next one
const COVER_BUDGET_MS = 4000;
const searches = new LRU<{ at: number; page: Page<SongResult> }>(300);

/** One page of Deezer's track search. `offset` is the position of the first result. */
export async function searchTracks(rawQuery: string, limit: number, offset: number) {
	const query = rawQuery.replace(CONTROL, ' ').replace(/\s+/g, ' ').trim();
	if (!query) fail(400, 'Missing q');
	if (query.length > MAX_QUERY) fail(400, `q can be at most ${MAX_QUERY} characters`);
	const key = `${query.toLowerCase()}|${limit}|${offset}`;
	const cached = searches.get(key);
	if (cached && Date.now() - cached.at < SEARCH_TTL_MS) return cached.page;

	const found = (await deezer('/search', { q: query, limit: limit, index: offset })) as {
		data?: unknown[];
		next?: string;
		total?: number;
	} | null;
	const tracks = (found?.data ?? []).flatMap((raw) => toTrack(raw) ?? []);
	const unique = [...new Map(tracks.map((t) => [t.id, t])).values()];

	// copy the covers (a few at a time) and wait for them a moment
	const coverIds = [...new Set(unique.flatMap((t) => t.cover_id ?? []))];
	const covers = new Map<string, string | null>();
	const copies = coverIds.map((coverId) => ({ coverId, job: ensureCover(coverId) }));
	await Promise.all(
		copies.map(async ({ coverId, job }) =>
			covers.set(coverId, await Promise.race([job, sleep(COVER_BUDGET_MS, null)]))
		)
	);
	await save(unique, covers);
	// the covers that took longer are filled in when they are ready
	for (const { coverId, job } of copies)
		if (!covers.get(coverId))
			void job.then((path) => {
				if (!path) return;
				const ids = unique.filter((t) => t.cover_id === coverId).map((t) => t.id);
				return db.update(songs).set({ cover: path }).where(inArray(songs.deezer_id, ids));
			});

	const page: Page<SongResult> = {
		items: unique.map((t) => ({
			provider: 'deezer',
			id: String(t.id),
			title: t.title,
			artist: t.artist,
			album: t.album,
			duration_ms: t.duration_ms,
			explicit: t.explicit,
			cover: (t.cover_id && covers.get(t.cover_id)) || null,
			url: trackUrl(t.id),
			isrc: t.isrc,
			has_preview: t.preview !== null
		})),
		next_cursor: found?.next && unique.length > 0 ? String(offset + limit) : null
	};
	// a page missing covers isn't kept, so the next search tries again
	if (unique.every((t) => !t.cover_id || covers.get(t.cover_id)))
		searches.set(key, { at: Date.now(), page });
	return page;
}

// ---------------------------------------------------------------------------------------------
// links

const LINK_HOSTS = new Set(['deezer.com', 'www.deezer.com']);
const SHORT_HOST = 'link.deezer.com';
const MAX_LINK = 500;

/** The track id in a deezer.com link: deezer.com/track/1, deezer.com/en/track/1?utm=… */
function trackIdOfLink(url: URL): number | null {
	if (url.protocol !== 'https:' || !LINK_HOSTS.has(url.hostname.toLowerCase())) return null;
	return parseTrackId(/^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?track\/(\d+)\/?$/i.exec(url.pathname)?.[1]);
}

/**
 * The Deezer track a link points to: a deezer.com track link or a short link.deezer.com/s/…
 * (followed, a hop at a time, only while it stays on Deezer's own hosts). Null when it isn't one.
 */
export async function resolveTrackLink(raw: string): Promise<number | null> {
	if (raw.length > MAX_LINK) return null;
	let url: URL;
	try {
		url = new URL(raw.trim());
	} catch {
		return null;
	}
	for (let hop = 0; hop < 4; hop++) {
		const id = trackIdOfLink(url);
		if (id !== null) return id;
		if (
			url.protocol !== 'https:' ||
			url.hostname.toLowerCase() !== SHORT_HOST ||
			!/^\/s\/[A-Za-z0-9]{1,64}\/?$/.test(url.pathname)
		)
			return null;
		let res: Response;
		try {
			res = await fetch(url, {
				redirect: 'manual',
				headers: { 'user-agent': userAgent },
				signal: AbortSignal.timeout(5000)
			});
		} catch {
			unavailable();
		}
		await res.body?.cancel();
		const location = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
		if (!location) return null;
		try {
			url = new URL(location, url);
		} catch {
			return null;
		}
	}
	return null;
}

// ---------------------------------------------------------------------------------------------
// songs on posts, messages and profiles

const MAX_LYRIC_LINES = 4;
const MAX_LYRIC_CHARS = 300;

/** A line the way lyrics are compared: no case, punctuation or spacing. */
export const lyricKey = (line: string) =>
	line
		.toLowerCase()
		.normalize('NFKD')
		.replace(/[^\p{L}\p{N}]+/gu, ' ')
		.trim();

/**
 * The excerpt of a request: at most 4 lines and 300 characters in all, no control characters.
 * `source` is `lrclib` only when every line is a line of the lyrics LRCLIB gave us for the track
 * (compared without case or punctuation), `author` otherwise.
 */
export function parseLyrics(raw: unknown, plain: string | null): Song['lyrics'] {
	if (raw === undefined || raw === null) return undefined;
	if (typeof raw !== 'object' || Array.isArray(raw)) fail(400, 'song.lyrics must be an object');
	const lines = (raw as { lines?: unknown }).lines;
	if (!Array.isArray(lines) || lines.some((line) => typeof line !== 'string'))
		fail(400, 'song.lyrics.lines must be a list of strings');
	if (lines.length > 20) fail(400, `song.lyrics.lines can have at most ${MAX_LYRIC_LINES} lines`);
	const clean: string[] = [];
	for (const line of lines as string[]) {
		if (HAS_CONTROL.test(line)) fail(400, 'song.lyrics.lines can not have control characters');
		const trimmed = line.trim();
		if (trimmed) clean.push(trimmed);
	}
	if (clean.length === 0) return undefined;
	if (clean.length > MAX_LYRIC_LINES)
		fail(400, `song.lyrics.lines can have at most ${MAX_LYRIC_LINES} lines`);
	if (clean.join('\n').length > MAX_LYRIC_CHARS)
		fail(400, `song.lyrics can have at most ${MAX_LYRIC_CHARS} characters`);
	const known = new Set(plain?.split(/\r?\n/).map(lyricKey).filter(Boolean));
	const fromLrclib = clean.every((line) => known.has(lyricKey(line)));
	return { lines: clean, source: fromLrclib ? 'lrclib' : 'author' };
}

/**
 * The song of a new post, message or profile: `{ id, lyrics?: { lines } }`, or a JSON string of
 * that (multipart). The track is read from Deezer (through the cache) and the snapshot built from
 * it. Undefined when the request has no song. Throws a 400 for anything else, 403 when songs are
 * off, 404 for a track that doesn't exist and 503 while Deezer can't be reached.
 */
export async function parseSong(raw: unknown, userId: number): Promise<Song | undefined> {
	if (raw === undefined || raw === null || raw === '') return undefined;
	if (typeof raw === 'string') {
		try {
			raw = JSON.parse(raw);
		} catch {
			fail(400, 'song must be an object');
		}
	}
	if (typeof raw !== 'object' || raw === null || Array.isArray(raw))
		fail(
			400,
			'song must be an object: { "id": "<Deezer track id>", "lyrics": { "lines": [...] } }'
		);
	requireMusic();
	// every new track is a request to Deezer
	rateLimit(`music-attach:${userId}`, 60, 60_000, 'You are attaching songs too fast');
	const input = raw as { id?: unknown; lyrics?: unknown };
	const id = parseTrackId(input.id);
	if (id === null) fail(400, 'song.id must be a Deezer track id');
	const row = await getTrack(id);
	if (!row) fail(404, 'Song not found');
	const lyrics = parseLyrics(input.lyrics, lyricsEnabled() ? row.lyrics_plain : null);
	return { ...toSong(row), ...(lyrics ? { lyrics } : {}) };
}

// ---------------------------------------------------------------------------------------------
// housekeeping

/** Deletes cached tracks nobody asked for in a month, and their covers when nothing shows them. */
async function sweep() {
	const old = await db
		.delete(songs)
		.where(lt(songs.fetched_at, new Date(Date.now() - FORGET_MS)))
		.returning({ cover: songs.cover });
	for (const cover of new Set(old.map((r) => r.cover)))
		await removePreviewImage(cover, async () => {
			if (!cover) return true;
			const [used] = await db.execute<{ used: boolean }>(sql`SELECT (
				EXISTS (SELECT 1 FROM songs WHERE cover = ${cover})
				OR EXISTS (SELECT 1 FROM posts WHERE song->>'cover' = ${cover})
				OR EXISTS (SELECT 1 FROM messages WHERE song->>'cover' = ${cover})
				OR EXISTS (SELECT 1 FROM group_messages WHERE song->>'cover' = ${cover})
				OR EXISTS (SELECT 1 FROM users WHERE profile_song->>'cover' = ${cover})
			) AS used`);
			return used?.used ?? true;
		});
}

// also with MUSIC=off, which leaves the rows of before
setInterval(() => {
	sweep().catch((e) => console.error('music: sweep failed', e));
}, SWEEP_MS).unref?.();
