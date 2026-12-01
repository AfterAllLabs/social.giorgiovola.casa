/**
 * Songs in the web UI: searching Deezer's catalogue through our own server (/api/v1/music), the
 * lyric excerpt rules and Deezer links. Playing previews is audioPlayer.svelte.ts.
 */

import { api, withCursor, type Page } from './api.js';
import type { Song, SongLyrics } from './types.js';

/** What GET /instance says about songs; null when they are off (then no song UI at all). */
export type MusicConfig = { provider: 'deezer'; previews: boolean; lyrics: boolean };

/** A track from search or lookup: a Song plus whether it has a preview to play. */
export type SongResult = Song & { has_preview: boolean };

/** The lyric excerpt limits of the server (validation of `song.lyrics`). */
export const MAX_LYRIC_LINES = 4;
export const MAX_LYRIC_CHARS = 300;

/** The lyrics of a track as LRCLIB has them, for the picker. Blank lines separate verses. */
export type TrackLyrics = {
	plain: string[] | null;
	synced: { start_ms: number; text: string }[] | null;
};

export const searchSongs = (query: string, cursor: string | null, signal?: AbortSignal) => {
	const path = `music/search?q=${encodeURIComponent(query)}&limit=20`;
	return api<Page<SongResult>>(cursor ? withCursor(path, cursor) : path, { signal });
};

export const resolveSong = (url: string) =>
	api<SongResult>(`music/tracks/resolve?url=${encodeURIComponent(url)}`);

export const trackLyrics = (id: string) => api<TrackLyrics>(`music/tracks/${id}/lyrics`);

/** What a post or message sends for a song: the id, and the lyric lines when the author chose some. */
export const songBody = (song: Song) => ({
	id: song.id,
	...(song.lyrics?.lines.length ? { lyrics: { lines: song.lyrics.lines } } : {})
});

/**
 * The `profile_song` field of a profile edit: nothing when the song is the one already saved (the
 * server would read it from Deezer again), else the song as sent (`{ id, lyrics? }`) or null to
 * remove it.
 */
export const profileSongChange = (song: Song | null, saved: Song | null) => {
	const next = song ? songBody(song) : null;
	return JSON.stringify(next) === JSON.stringify(saved ? songBody(saved) : null)
		? {}
		: { profile_song: next };
};

/** The song with these lyrics (or without). `source` is the server's to decide; it is only for show. */
export const withLyrics = (
	song: Song,
	lines: string[] | null,
	source?: SongLyrics['source']
): Song => {
	const rest = { ...song };
	delete rest.lyrics;
	return lines && lines.length > 0
		? { ...rest, lyrics: { lines, source: source ?? 'author' } }
		: rest;
};

/** Whether `lines` fit the limits: at most 4 non-blank lines and 300 characters in all. */
export const lyricsFit = (lines: string[]) =>
	lines.length <= MAX_LYRIC_LINES && lines.join('').length <= MAX_LYRIC_CHARS;

const DEEZER_TRACK =
	/https?:\/\/(?:(?:www\.)?deezer\.com\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?track\/\d+|link\.deezer\.com\/s\/[A-Za-z0-9]+)[^\s]*/i;

/** The Deezer track link a pasted text is (nothing else around it), or null. */
export function deezerLinkOf(text: string): string | null {
	const t = text.trim();
	const m = DEEZER_TRACK.exec(t);
	return m && m[0] === t ? t : null;
}

// a cover is Deezer's image CDN (Song.cover, the size is a path segment), or for songs attached
// before covers were hotlinked our own copy: nothing else is ever loaded as one
const DEEZER_COVER =
	/^(https:\/\/cdn-images\.dzcdn\.net\/images\/cover\/[0-9a-f]{32}\/)\d{2,4}x\d{2,4}((?:-[0-9a-f]{6}-\d{1,3}-\d{1,2}-\d{1,2})?\.jpg)$/;
const OWN_COVER = /^\/previews\/[0-9a-f]{64}\.webp$/;

/**
 * What to put in an `<img src>` for a song's cover at about `size` pixels (a square), null when
 * there is none or it isn't one of the two kinds above. Covers are used as they are: Deezer's own
 * URL, never prefixed with our origin or fetched through our server.
 */
export function coverSrc(cover: string | null | undefined, size = 250): string | null {
	if (!cover) return null;
	const deezer = DEEZER_COVER.exec(cover);
	if (deezer) return `${deezer[1]}${size}x${size}${deezer[2]}`;
	return OWN_COVER.test(cover) ? cover : null;
}

/** A preview as it plays: the shared player's source. */
export const previewUrl = (id: string) => `/api/v1/music/tracks/${encodeURIComponent(id)}/preview`;
