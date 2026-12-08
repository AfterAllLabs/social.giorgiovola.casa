import { version } from '$app/env';
import { LYRICS, MUSIC } from '$app/env/private';
import { PUBLIC_URL } from '$app/env/public';
import type { Song } from '#lib/types.js';
import { eq, lt } from 'drizzle-orm';
import { ApiError, fail, rateLimit, type Page } from './api.js';
import { TtlCache } from './cache.js';
import { limitConcurrency } from './concurrency.js';
import { db, song_lyrics } from './db/index.js';

/**
 * Songs come from Deezer (https://developers.deezer.com/api/simpleapi: no key for catalogue reads).
 * Browsers can't call it (no CORS), so search and lookups go through this server, which also keeps
 * readers' and authors' addresses and queries away from Deezer. What it gives us:
 *
 * - metadata (title, artist, album, duration, isrc), kept in memory only (bounded caches below):
 *   Deezer's terms don't allow a database of its content, so there is no table of tracks;
 * - the cover, as the URL of Deezer's own image CDN. It is hotlinked, never copied: viewers'
 *   browsers load it from Deezer, like KLIPY's GIFs;
 * - a 30 second MP3 preview, whose URL is signed and expires after about 15 minutes. It is kept
 *   in memory only to answer the next play, and never copied into a post.
 *
 * A post, message or profile stores the minimum to draw its card without asking Deezer on every
 * view, a snapshot of the track (`Song`), built here from the track id the client sends: nobody
 * can post a made-up title or cover.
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

/** What we remember of a Deezer track, in memory only. */
export type Track = {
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

/**
 * Deezer's image CDN, the only host a cover can be on (it is also the CSP img-src of
 * vite.config.ts). Covers are stable, unsigned URLs named after the image's md5. The size is a
 * path segment: clients may ask for a smaller one (see coverSrc in src/lib/songs.ts), we give 500.
 */
const COVER_HOST = 'cdn-images.dzcdn.net';
const COVER_SIZE = '500x500-000000-80-0-0';

/** The cover URL of a Deezer image id (its 32 hex md5), null for anything else. */
export const coverUrl = (coverId: string | null) =>
	coverId && /^[0-9a-f]{32}$/.test(coverId)
		? `https://${COVER_HOST}/images/cover/${coverId}/${COVER_SIZE}.jpg`
		: null;

// ---------------------------------------------------------------------------------------------
// the caches: in memory, bounded, and gone with the process

export const trackUrl = (id: number | string) => `https://www.deezer.com/track/${id}`;

// metadata is asked for again after an hour, a search after ten minutes; the preview URL it holds
// is only used until shortly before it expires
const TRACK_TTL_MS = 60 * 60_000;
const SEARCH_TTL_MS = 10 * 60_000;
const PREVIEW_MARGIN_MS = 60_000;
// ids Deezer doesn't know, so a wrong link or id isn't looked up again for a while
const MISSING_TTL_MS = 10 * 60_000;

const tracks = new TtlCache<Track>(2000);
const searches = new TtlCache<Page<SongResult>>(300);
const missing = new TtlCache<true>(1000);
// one request to Deezer per track at a time, however many ask for it
const loading = new Map<number, Promise<Track | null>>();

/** The snapshot a post stores of a track. */
export function toSong(track: Track): Song {
	return {
		provider: 'deezer',
		id: String(track.id),
		title: track.title,
		artist: track.artist,
		album: track.album,
		duration_ms: track.duration_ms,
		explicit: track.explicit,
		cover: coverUrl(track.cover_id),
		url: trackUrl(track.id),
		isrc: track.isrc
	};
}

/** What the picker lists: a song, and whether it has a preview to play. */
export type SongResult = Song & { has_preview: boolean };

/** The track as clients list it (the lookup endpoints). */
export const toResult = (track: Track): SongResult => ({
	...toSong(track),
	has_preview: track.preview !== null
});

const remember = (list: Track[]) => {
	for (const t of list) tracks.set(String(t.id), t, TRACK_TTL_MS);
};

/** The track from Deezer, remembered. Null when it doesn't exist. */
function fetchTrack(id: number): Promise<Track | null> {
	const pending = loading.get(id);
	if (pending) return pending;
	const job = (async () => {
		if (missing.get(String(id))) return null;
		const track = toTrack(await deezer(`/track/${id}`));
		if (!track || track.id !== id) {
			missing.set(String(id), true, MISSING_TTL_MS);
			return null;
		}
		remember([track]);
		return track;
	})().finally(() => loading.delete(id));
	loading.set(id, job);
	return job;
}

/** A track by Deezer id, from memory while it is fresh. Null when the track doesn't exist. */
export async function getTrack(id: number): Promise<Track | null> {
	return tracks.get(String(id)) ?? fetchTrack(id);
}

/**
 * A preview URL that is good for a while longer, null when the track has none. Looked up again
 * on Deezer once the remembered one is about to expire.
 */
export async function freshPreview(id: number): Promise<string | null> {
	const known = tracks.get(String(id));
	if (known && !known.preview) return null;
	if (known?.preview && known.preview.expires.getTime() > Date.now() + PREVIEW_MARGIN_MS)
		return known.preview.url;
	return (await fetchTrack(id))?.preview?.url ?? null;
}

// ---------------------------------------------------------------------------------------------
// search

const MAX_QUERY = 100;

/** One page of Deezer's track search. `offset` is the position of the first result. */
export async function searchTracks(rawQuery: string, limit: number, offset: number) {
	const query = rawQuery.replace(CONTROL, ' ').replace(/\s+/g, ' ').trim();
	if (!query) fail(400, 'Missing q');
	if (query.length > MAX_QUERY) fail(400, `q can be at most ${MAX_QUERY} characters`);
	const key = `${query.toLowerCase()}|${limit}|${offset}`;
	const cached = searches.get(key);
	if (cached) return cached;

	const found = (await deezer('/search', { q: query, limit: limit, index: offset })) as {
		data?: unknown[];
		next?: string;
		total?: number;
	} | null;
	const list = (found?.data ?? []).flatMap((raw) => toTrack(raw) ?? []);
	const unique = [...new Map(list.map((t) => [t.id, t])).values()];
	// attaching one of them right after needs no request to Deezer
	remember(unique);

	const page: Page<SongResult> = {
		items: unique.map(toResult),
		next_cursor: found?.next && unique.length > 0 ? String(offset + limit) : null
	};
	searches.set(key, page, SEARCH_TTL_MS);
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
 * Whether a link looks like a Deezer track: deezer.com/…/track/<id> or link.deezer.com/s/…, with
 * no request (resolveTrackLink says which track, and whether a short link really is one).
 */
export function isDeezerTrackLink(raw: string): boolean {
	if (raw.length > MAX_LINK) return false;
	let url: URL;
	try {
		url = new URL(raw.trim());
	} catch {
		return false;
	}
	if (trackIdOfLink(url) !== null) return true;
	return (
		url.protocol === 'https:' &&
		url.hostname.toLowerCase() === SHORT_HOST &&
		/^\/s\/[A-Za-z0-9]{1,64}\/?$/.test(url.pathname)
	);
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
			url.port ||
			url.username ||
			url.password ||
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
	const track = await getTrack(id);
	if (!track) fail(404, 'Song not found');
	// only what LRCLIB already gave us (no request): the lines are `author` without it
	const [known] = lyricsEnabled()
		? await db
				.select({ plain: song_lyrics.plain })
				.from(song_lyrics)
				.where(eq(song_lyrics.deezer_id, id))
		: [];
	const lyrics = parseLyrics(input.lyrics, known?.plain ?? null);
	return { ...toSong(track), ...(lyrics ? { lyrics } : {}) };
}

// ---------------------------------------------------------------------------------------------
// housekeeping

// lyrics are refreshed after a month (see lyrics.ts): a row left alone for two is not wanted
const LYRICS_FORGET_MS = 60 * 24 * 60 * 60 * 1000;
const SWEEP_MS = 6 * 60 * 60 * 1000;

/** Deletes the lyrics nobody asked for in two months. */
async function sweep() {
	await db
		.delete(song_lyrics)
		.where(lt(song_lyrics.checked_at, new Date(Date.now() - LYRICS_FORGET_MS)));
}

// also with MUSIC=off, which leaves the rows of before
setInterval(() => {
	sweep().catch((e) => console.error('music: sweep failed', e));
}, SWEEP_MS).unref?.();
