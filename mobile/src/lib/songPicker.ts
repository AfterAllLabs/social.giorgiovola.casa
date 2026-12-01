import { router } from 'expo-router';
import type { Song, SongResult } from './types';

// the song and lyrics pickers are routes (src/app/compose/song.tsx, lyrics.tsx) that answer the
// screen that opened them, like pickProfile does for its sheet: `await chooseSong()`. What the
// route is asked is kept here, since a route's params can't carry a song

type Pending<Ask, Answer> = { ask: Ask; resolve: (answer: Answer) => void };

let songRequest: Pending<null, SongResult | null> | null = null;
let lyricsRequest: Pending<Song, string[] | null | undefined> | null = null;

/** Opens the song search; answers the song picked, null when it was closed without one. */
export function chooseSong() {
	songRequest?.resolve(null);
	return new Promise<SongResult | null>((resolve) => {
		songRequest = { ask: null, resolve };
		router.push('/compose/song');
	});
}

/** Whether the song route is open for someone (it closes itself when nothing asked for it). */
export const songAsked = () => !!songRequest;

/** Answers the open request: the song picked, or null. */
export function answerSong(song: SongResult | null) {
	const request = songRequest;
	songRequest = null;
	request?.resolve(song);
}

/**
 * Opens the lyrics picker for a song: answers the lines chosen (up to 4), null to take the
 * lyrics off the song, undefined when it was closed without a choice.
 */
export function chooseLyrics(song: Song) {
	lyricsRequest?.resolve(undefined);
	return new Promise<string[] | null | undefined>((resolve) => {
		lyricsRequest = { ask: song, resolve };
		router.push('/compose/lyrics');
	});
}

/** The song the lyrics picker was opened for, if it was. */
export const lyricsAsked = () => lyricsRequest?.ask ?? null;

export function answerLyrics(lines: string[] | null | undefined) {
	const request = lyricsRequest;
	lyricsRequest = null;
	request?.resolve(lines);
}
