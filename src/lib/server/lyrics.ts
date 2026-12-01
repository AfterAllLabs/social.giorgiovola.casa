import { eq } from 'drizzle-orm';
import { ApiError, fail } from './api.js';
import { db, song_lyrics } from './db/index.js';
import { lyricsEnabled, userAgent, type Track } from './music.js';

/**
 * Lyrics come from LRCLIB (https://lrclib.net/docs): free, no key, plain and time-synced lyrics
 * from a community database. They are only used to pick an excerpt: an author sees the lyrics
 * of the song they attach in the picker, and the excerpt (4 lines at most, see music.ts) is what
 * a post keeps. They come from LRCLIB, not Deezer, so unlike the tracks (memory only, see music.ts)
 * they are kept in `song_lyrics`, which only /music/tracks/:id/lyrics (accounts, rate limited) and
 * the check of an excerpt's source read.
 */

const API = 'https://lrclib.net/api';
const TIMEOUT_MS = 6000;
// a track LRCLIB had lyrics for is not asked again for a month, one it hadn't after a day
const FOUND_MS = 30 * 24 * 60 * 60 * 1000;
const MISSING_MS = 24 * 60 * 60 * 1000;
// LRCLIB's duration may differ from Deezer's by a little (another master, a trimmed intro)
const DURATION_SLACK_S = 3;
const MAX_LYRICS = 100_000;

type Entry = {
	trackName?: string;
	artistName?: string;
	albumName?: string | null;
	duration?: number | null;
	instrumental?: boolean;
	plainLyrics?: string | null;
	syncedLyrics?: string | null;
};

/** LRCLIB's answer for a path, null when it has no such track. */
async function lrclib(path: string, params: Record<string, string>): Promise<unknown> {
	const url = new URL(API + path);
	for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
	let res: Response;
	try {
		res = await fetch(url, {
			headers: { accept: 'application/json', 'user-agent': userAgent },
			signal: AbortSignal.timeout(TIMEOUT_MS)
		});
	} catch (e) {
		console.error('lyrics: lrclib request failed', path, e);
		unavailable();
	}
	if (res.status === 404) {
		await res.body?.cancel();
		return null;
	}
	if (!res.ok) {
		await res.body?.cancel();
		console.error('lyrics: lrclib answered', res.status, path);
		unavailable();
	}
	return res.json();
}

function unavailable(): never {
	fail(503, 'Lyrics are unavailable right now, try again in a moment', { 'Retry-After': '5' });
}

/** The title without the parts that name a version: "Get Lucky (Radio Edit - feat. …)" → "Get Lucky". */
export function baseTitle(title: string) {
	return (
		title
			.replace(/\s*[([].*?[)\]]/g, '')
			.replace(/\s+-\s+.*$/, '')
			.trim() || title
	);
}

/** The lines of an LRC text with their start time, in order. */
export function parseSynced(lrc: string): { start_ms: number; text: string }[] {
	const lines: { start_ms: number; text: string }[] = [];
	for (const raw of lrc.split(/\r?\n/)) {
		const tags = [...raw.matchAll(/\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g)];
		if (tags.length === 0) continue;
		const text = raw.slice(raw.lastIndexOf(']') + 1).trim();
		for (const [, min, sec, frac] of tags) {
			const ms = frac ? Number(frac.padEnd(3, '0').slice(0, 3)) : 0;
			lines.push({ start_ms: (Number(min) * 60 + Number(sec)) * 1000 + ms, text });
		}
	}
	return lines.sort((a, b) => a.start_ms - b.start_ms);
}

/** Plain lyrics of an LRC text, when the entry only has the synced ones. */
const plainOfSynced = (lrc: string) =>
	parseSynced(lrc)
		.map((l) => l.text)
		.join('\n');

const usable = (e: unknown): e is Entry =>
	!!e &&
	typeof e === 'object' &&
	(e as Entry).instrumental !== true &&
	(typeof (e as Entry).plainLyrics === 'string' || typeof (e as Entry).syncedLyrics === 'string');

/** The entry that matches the track best: the closest in length, its album when it has one. */
function best(entries: unknown[], row: Track): Entry | null {
	const seconds = row.duration_ms / 1000;
	const album = row.album?.toLowerCase();
	const ranked = entries
		.filter(usable)
		.filter(
			(e) =>
				!seconds ||
				typeof e.duration !== 'number' ||
				Math.abs(e.duration - seconds) <= DURATION_SLACK_S
		)
		.map((e) => ({
			entry: e,
			score:
				Math.abs((e.duration ?? seconds) - seconds) -
				(album && e.albumName?.toLowerCase() === album ? 1 : 0) -
				(typeof e.syncedLyrics === 'string' ? 0.5 : 0)
		}))
		.sort((a, b) => a.score - b.score);
	return ranked[0]?.entry ?? null;
}

/** Looks the track up on LRCLIB: an exact match first, then a search. */
async function find(row: Track): Promise<Entry | null> {
	const seconds = Math.round(row.duration_ms / 1000);
	const exact = await lrclib('/get', {
		track_name: row.title,
		artist_name: row.artist,
		album_name: row.album ?? '',
		duration: String(seconds)
	});
	if (usable(exact)) return exact;
	const title = baseTitle(row.title);
	const searches: Record<string, string>[] = [
		{ track_name: title, artist_name: row.artist },
		{ q: `${title} ${row.artist}` }
	];
	for (const params of searches) {
		const found = await lrclib('/search', params);
		const match = Array.isArray(found) ? best(found, row) : null;
		if (match) return match;
	}
	return null;
}

export type Lyrics = {
	/** the lyrics, one line per entry; blank lines mark the breaks between verses */
	plain: string[] | null;
	/** the lines with their start time in the song, null when LRCLIB has no synced lyrics */
	synced: { start_ms: number; text: string }[] | null;
};

/**
 * The lyrics of a track (see music.ts getTrack), from LRCLIB unless `song_lyrics` already has
 * them: those are kept for a month, an empty answer for a day. A 503 when LRCLIB can't be reached.
 */
export async function lyricsOf(track: Track): Promise<Lyrics> {
	if (!lyricsEnabled()) fail(403, 'Lyrics are turned off on this instance');
	const [row] = await db.select().from(song_lyrics).where(eq(song_lyrics.deezer_id, track.id));
	const age = row ? Date.now() - row.checked_at.getTime() : Infinity;
	const found = !!row && (row.plain !== null || row.synced !== null);
	if (row && age < (found ? FOUND_MS : MISSING_MS)) return shape(row.plain, row.synced);

	let entry: Entry | null;
	try {
		entry = await find(track);
	} catch (e) {
		// an old copy is better than none while LRCLIB is down
		if (e instanceof ApiError && row && found) return shape(row.plain, row.synced);
		throw e;
	}
	const synced = entry?.syncedLyrics?.trim().slice(0, MAX_LYRICS) || null;
	const plain =
		entry?.plainLyrics?.trim().slice(0, MAX_LYRICS) ||
		(synced ? plainOfSynced(synced) : null) ||
		null;
	const values = { plain, synced, checked_at: new Date() };
	await db
		.insert(song_lyrics)
		.values({ deezer_id: track.id, ...values })
		.onConflictDoUpdate({ target: song_lyrics.deezer_id, set: values });
	return shape(plain, synced);
}

function shape(plain: string | null, synced: string | null): Lyrics {
	const lines = synced ? parseSynced(synced) : [];
	return {
		plain: plain ? plain.split(/\r?\n/).map((line) => line.trimEnd()) : null,
		synced: lines.length ? lines : null
	};
}
