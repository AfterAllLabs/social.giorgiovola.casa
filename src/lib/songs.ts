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

export const trackLyrics = (id: string) =>
	api<TrackLyrics>(`music/tracks/${encodeURIComponent(id)}/lyrics`);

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

// a cover's address, and the one place that decides what may be loaded as one
export { coverSrc } from './songCover.js';

/** A preview as it plays: the shared player's source. */
export const previewUrl = (id: string) => `/api/v1/music/tracks/${encodeURIComponent(id)}/preview`;
