import { api, withQuery } from './api';
import type { Page, Song, SongLyrics, SongResult } from './types';

// songs in the composer, the chat input and the profile settings (docs/songs-plan.md): searching
// Deezer's catalogue through the instance's own server (/api/v1/music), the lyric excerpt rules
// and Deezer links. Showing them is components/SongCard.tsx, playing previews voicePlayer.tsx

/** the lyric excerpt limits of the server (validation of `song.lyrics`) */
export const MAX_LYRIC_LINES = 4;
export const MAX_LYRIC_CHARS = 300;

/** the lyrics of a track as LRCLIB has them, for the picker. Blank lines separate verses */
export type TrackLyrics = {
	plain: string[] | null;
	synced: { start_ms: number; text: string }[] | null;
};

export const searchSongs = (
	query: string,
	cursor: string | null,
	signal?: AbortSignal
): Promise<Page<SongResult>> =>
	api(withQuery('music/search', { q: query, limit: 20, cursor }), { signal });

export const resolveSong = (url: string) =>
	api<SongResult>(withQuery('music/tracks/resolve', { url }));

export const trackLyrics = (id: string) => api<TrackLyrics>(`music/tracks/${id}/lyrics`);

/** what a post, message or profile sends for a song: the id, and the lyric lines if there are any */
export const songBody = (song: Song) => ({
	id: song.id,
	...(song.lyrics?.lines.length ? { lyrics: { lines: song.lyrics.lines } } : {})
});

/**
 * The `profile_song` field of a profile edit: nothing when the song is the one already saved (the
 * server would read it from Deezer again), else the song as sent or null to remove it.
 */
export const profileSongChange = (song: Song | null, saved: Song | null | undefined) => {
	const next = song ? songBody(song) : null;
	return JSON.stringify(next) === JSON.stringify(saved ? songBody(saved) : null)
		? {}
		: { profile_song: next };
};

/** the song with these lyrics (or without). `source` is the server's to decide: it is for show */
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

/** whether `lines` fit the limits: at most 4 non-blank lines and 300 characters in all */
export const lyricsFit = (lines: string[]) =>
	lines.length <= MAX_LYRIC_LINES && lines.join('').length <= MAX_LYRIC_CHARS;

const DEEZER_TRACK =
	/https?:\/\/(?:(?:www\.)?deezer\.com\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?track\/\d+|link\.deezer\.com\/s\/[A-Za-z0-9]+)[^\s]*/i;

/** the Deezer track link in a text, when it is the whole text but for blanks, else null */
export function deezerLinkOf(text: string): string | null {
	const t = text.trim();
	const m = DEEZER_TRACK.exec(t);
	return m && m[0] === t ? t : null;
}

/**
 * A Deezer track link that was just typed or pasted into `text`: the new text holds one more
 * link than before, and it is the one added. Pasting is the only way a whole link appears at
 * once, so a few characters typed never count.
 */
export function addedDeezerLink(before: string, after: string): string | null {
	if (after.length - before.length < 12) return null;
	const links = (t: string) => t.match(new RegExp(DEEZER_TRACK.source, 'gi')) ?? [];
	const had = new Set(links(before));
	return links(after).find((link) => !had.has(link)) ?? null;
}
