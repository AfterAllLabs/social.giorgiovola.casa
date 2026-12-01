import { MUSIC } from '$app/env/private';
import type { Song } from '#lib/types.js';
import { TtlCache } from './cache.js';
import { firstExternalLink } from './linkPreviews.js';
import { getTrack, isDeezerTrackLink, resolveTrackLink, toSong } from './music.js';

/**
 * Deezer track links in posts and messages as songs: when the first external link of a text is a
 * Deezer track (deezer.com/…/track/<id> or a link.deezer.com/s/… short link), clients show the
 * song card instead of a generic link preview (`link_song`). Nothing is stored for it: the track
 * comes from music.ts's in-memory caches (and Deezer when they are cold), the short link's target
 * from a small cache here.
 */

// how long a read waits for Deezer when the track isn't cached: a timeline stays quick, and the
// lookup goes on in the background so the next load has it
const READ_WAIT_MS = 1500;
// a short link always points to the same track
const SHORT_TTL_MS = 60 * 60_000;
const MAX_PER_CALL = 30;

const shortLinks = new TtlCache<number>(500);
const inFlight = new Map<string, Promise<Song | null>>();

async function trackIdOf(url: string) {
	const known = shortLinks.get(url);
	if (known !== undefined) return known;
	const id = await resolveTrackLink(url);
	if (id !== null) shortLinks.set(url, id, SHORT_TTL_MS);
	return id;
}

/** The song of a Deezer link, null when it isn't a track, doesn't exist or Deezer is unreachable. */
function songOfLink(url: string): Promise<Song | null> {
	const pending = inFlight.get(url);
	if (pending) return pending;
	const job = (async () => {
		try {
			const id = await trackIdOf(url);
			const track = id === null ? null : await getTrack(id);
			return track ? toSong(track) : null;
		} catch {
			// quota or an outage (a 503): the link stays a link until Deezer is back
			return null;
		}
	})().finally(() => inFlight.delete(url));
	inFlight.set(url, job);
	return job;
}

/** The Deezer track link of a text: its first external link, when that one is a track. */
function deezerLinkOf(content: string): string | null {
	const url = firstExternalLink(content);
	return url && isDeezerTrackLink(url) ? url : null;
}

/**
 * The song of the Deezer track each text links to first (null when there is none, or Deezer
 * didn't answer in time). Pass an empty text for the ones that have a song attached already.
 */
export async function linkedSongs(contents: string[]): Promise<(Song | null)[]> {
	if (!MUSIC) return contents.map(() => null);
	const urls = contents.map(deezerLinkOf);
	const unique = [...new Set(urls.filter((u): u is string => u !== null))].slice(0, MAX_PER_CALL);
	if (unique.length === 0) return urls.map(() => null);

	// past the wait a lookup finishes by itself, and the next read finds the track cached
	let timer: ReturnType<typeof setTimeout> | undefined;
	const timeout = new Promise<null>((resolve) => {
		timer = setTimeout(() => resolve(null), READ_WAIT_MS);
	});
	const found = await Promise.all(
		unique.map((url) => Promise.race([songOfLink(url), timeout]))
	).finally(() => clearTimeout(timer));
	const byUrl = new Map(unique.map((url, i) => [url, found[i]]));
	return urls.map((url) => (url ? byUrl.get(url) ?? null : null));
}
