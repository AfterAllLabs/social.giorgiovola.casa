import { useAudioPlayer, type AudioPlayer, type AudioSource, type AudioStatus } from 'expo-audio';
import * as SecureStore from 'expo-secure-store';
import { useEffect, useSyncExternalStore } from 'react';
import { assetUrl, auth, avatarUrl, instanceImage } from './api';
import { isRecordingSession, playbackMode } from './audioSession';
import { useSession } from './session';
import type { Song, User, VoiceNote } from './types';

// the one audio player of the app (like the web's audioPlayer.svelte.ts): one expo-audio player,
// mounted once in the root layout (VoicePlayerHost). voice notes and the 30 second previews of
// songs are its two kinds of track: starting one stops the other, it keeps playing across screens
// and in the background, with lock screen controls

/** what the lock screen and the now playing bar say about a track */
export type TrackInfo = {
	/** a voice note: the sender's name; a song: its title */
	title: string;
	/** where it is ("Voice note", a group's name) */
	subtitle?: string;
	/** the sender, for its picture (lock screen, now playing bar) */
	user?: Pick<User, 'username' | 'avatar'>;
	/** what tapping the now playing bar opens: the post or the chat */
	href?: string;
	/** the first time it starts playing (DM listened receipts) */
	onStart?: () => void;
	/** when it played to the end (chats: the next unplayed note) */
	onEnd?: () => void;
};

export type VoiceTrack = TrackInfo & { note: VoiceNote; song?: undefined };
export type SongTrack = TrackInfo & { song: Song; note?: undefined };
/** a voice note, or the preview of a song */
export type Track = VoiceTrack | SongTrack;

/** how long a preview is (Deezer's) */
export const PREVIEW_S = 30;
const SONG_KEY = 'song:';

/** what tells tracks apart: a voice note's url, `song:<id>` for a song */
export const keyOf = (track: Track) => (track.song ? SONG_KEY + track.song.id : track.note.url);
export const songKey = (song: Song) => SONG_KEY + song.id;
/** the preview of a song, in seconds */
export const previewLength = (song: Song) => Math.min(PREVIEW_S, song.duration_ms / 1000);
/** in seconds */
export const lengthOf = (track: Track) =>
	track.song ? previewLength(track.song) : track.note.duration_ms / 1000;

export const RATES = [1, 1.5, 2] as const;
export type Rate = (typeof RATES)[number];

type State = {
	track: Track | null;
	playing: boolean;
	/** asked to play, not playing yet (loading, buffering) */
	loading: boolean;
	/** of the current track, in seconds */
	position: number;
	rate: Rate;
	/** what the session remembers: key → seconds; changes make a new map */
	positions: Map<string, number>;
	/** the songs that turned out to have no preview (their play button goes away) */
	noPreview: ReadonlySet<string>;
	error: string | null;
};

let state: State = {
	track: null,
	playing: false,
	loading: false,
	position: 0,
	rate: 1,
	positions: new Map(),
	noPreview: new Set(),
	error: null
};
const listeners = new Set<() => void>();

function set(next: Partial<State>) {
	state = { ...state, ...next };
	for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

/** a value of the state; return a primitive, so only what changed re-renders */
export function useVoice<T>(select: (s: State) => T): T {
	return useSyncExternalStore(subscribe, () => select(state));
}

export const getVoiceState = () => state;

let player: AudioPlayer | null = null;
/**
 * after a new source: seek to the remembered position once loaded, then play. `replaced` once
 * the source is in: until then the updates are still the note before's
 */
let pending: { seek: number; replaced: boolean; seeking?: boolean } | null = null;
/** onStart already ran for the current track */
let started = false;
/** the notes that started playing this session (groups have no listened receipts) */
const heard = new Set<string>();
export const wasHeard = (url: string) => heard.has(url);
/** counts play() calls, so a slow audio mode switch doesn't load a note asked for before */
let generation = 0;
/** the current track never got a source (a preview's address): play it again, don't resume */
let unresolved = false;

const RATE_KEY = 'voice_note_rate';
SecureStore.getItemAsync(RATE_KEY)
	.then((saved) => {
		const rate = Number(saved);
		if ((RATES as readonly number[]).includes(rate)) set({ rate: rate as Rate });
	})
	.catch(() => {});

/** set again before every play: other media (the GIFs' muted videos) may have changed it since */
const audioMode = playbackMode;

function remember(key: string, seconds: number | null) {
	const positions = new Map(state.positions);
	// a preview is short: it starts over
	if (seconds === null || seconds < 1 || key.startsWith(SONG_KEY)) positions.delete(key);
	else positions.set(key, seconds);
	return positions;
}

class NoPreview extends Error {}

/**
 * Where a song's preview is. The API redirects to a signed address on Deezer's CDN, and a player
 * would send the token along to it: so the redirect is followed here (fetch keeps the token to
 * the instance) and the player gets the final address, without headers. It expires after about
 * 15 minutes, so it is asked again every time the preview is played.
 */
async function previewSource(id: string): Promise<AudioSource> {
	const url = `${auth.server}/api/v1/music/tracks/${encodeURIComponent(id)}/preview`;
	const ctrl = new AbortController();
	const timer = setTimeout(() => ctrl.abort(), 10_000);
	try {
		const res = await fetch(url, {
			method: 'HEAD',
			headers: auth.token ? { Authorization: `Bearer ${auth.token}` } : undefined,
			signal: ctrl.signal
		});
		if (res.url && res.url !== url) return { uri: res.url };
		if (res.status === 404) throw new NoPreview();
		// the redirect wasn't visible: let the player follow it, without the token
		if (res.ok) return { uri: url };
		throw new Error(`preview ${res.status}`);
	} finally {
		clearTimeout(timer);
	}
}

/** Plays a track from where it was left, or pauses it when it's the one playing. */
export function toggle(track: Track) {
	if (state.track && keyOf(state.track) === keyOf(track)) {
		// the same note: keep the newer callbacks (the screen showing it re-rendered)
		set({ track });
		if (state.playing || state.loading) pause();
		else resume();
		return;
	}
	play(track);
}

/** Starts a track (stopping the one before), at its remembered position. */
export function play(track: Track, from?: number) {
	// a recording holds the microphone and the session
	if (!player || isRecordingSession()) return;
	const before = state.track;
	const positions = before ? remember(keyOf(before), state.position) : state.positions;
	const seek = from ?? positions.get(keyOf(track)) ?? 0;
	started = false;
	unresolved = false;
	pending = { seek, replaced: false };
	const gen = ++generation;
	player.pause();
	set({ track, playing: false, loading: true, position: seek, positions, error: null });
	audioMode().then(async () => {
		if (!player || gen !== generation) return;
		let source: AudioSource;
		if (track.song) {
			try {
				source = await previewSource(track.song.id);
			} catch (e) {
				if (gen !== generation) return;
				unresolved = true;
				pending = null;
				set({
					playing: false,
					loading: false,
					error: 'Couldn’t play',
					noPreview:
						e instanceof NoPreview ? new Set(state.noPreview).add(keyOf(track)) : state.noPreview
				});
				return;
			}
			if (!player || gen !== generation) return;
		} else source = instanceImage(track.note.url);
		player.replace(source);
		if (pending) pending.replaced = true;
		player.setPlaybackRate(state.rate);
		if (track.song)
			player.setActiveForLockScreen(
				true,
				{
					title: track.song.title,
					artist: track.song.artist,
					albumTitle: track.song.album ?? undefined,
					artworkUrl: track.song.cover ? assetUrl(track.song.cover) : undefined
				},
				{ showSeekBackward: false, showSeekForward: false }
			);
		else
			player.setActiveForLockScreen(
				true,
				{
					title: track.title,
					artist: track.subtitle ?? 'Voice note',
					artworkUrl: track.user ? avatarUrl(track.user, 300) : undefined
				},
				{ showSeekBackward: true, showSeekForward: true }
			);
		// replace() may have it loaded already (a source played before)
		if (player.isLoaded) onLoaded();
	});
}

function onLoaded() {
	const asked = pending;
	if (!player || !asked || asked.seeking) return;
	asked.seeking = true;
	const go = () => {
		// another note was asked for meanwhile
		if (pending !== asked) return;
		pending = null;
		player?.setPlaybackRate(state.rate);
		player?.play();
	};
	if (asked.seek > 0) player.seekTo(asked.seek).then(go, go);
	else go();
}

export function resume() {
	const track = state.track;
	if (!player || !track || isRecordingSession()) return;
	// it never got a source: start over
	if (unresolved) return play(track);
	const gen = generation;
	set({ loading: true, error: null });
	audioMode().then(() => {
		if (!player || gen !== generation) return;
		// played to the end: from the start again
		if (state.position >= lengthOf(track) - 0.3) player.seekTo(0).catch(() => {});
		player.setPlaybackRate(state.rate);
		player.play();
	});
}

export function pause() {
	player?.pause();
	set({ loading: false, playing: false });
}

/** Stops and forgets the current track (the now playing bar's close). */
export function stop() {
	const track = state.track;
	if (!track) return;
	player?.pause();
	player?.clearLockScreenControls();
	pending = null;
	unresolved = false;
	++generation;
	set({
		track: null,
		playing: false,
		loading: false,
		position: 0,
		positions: remember(keyOf(track), state.position),
		error: null
	});
}

/** Moves a note to `seconds`: the playing one now, another one for when it plays. */
export function seek(note: VoiceNote, seconds: number) {
	const to = Math.max(0, Math.min(note.duration_ms / 1000, seconds));
	if (state.track && keyOf(state.track) === note.url) {
		if (pending && !pending.seeking) pending.seek = to;
		else player?.seekTo(to).catch(() => {});
		set({ position: to });
	} else set({ positions: remember(note.url, to) });
}

/** Whether the track with this key (see keyOf) is the current one. */
export const isCurrent = (s: State, key: string) => !!s.track && keyOf(s.track) === key;

/** Where a track is: the playing one's position, else what the session remembers. */
export const positionOf = (s: State, key: string) =>
	isCurrent(s, key) ? s.position : s.positions.get(key) ?? 0;

export function skip(note: VoiceNote, seconds: number) {
	seek(note, positionOf(state, note.url) + seconds);
}

export function setRate(rate: Rate) {
	set({ rate });
	player?.setPlaybackRate(rate);
	SecureStore.setItemAsync(RATE_KEY, String(rate)).catch(() => {});
}

export const nextRate = (rate: Rate): Rate => RATES[(RATES.indexOf(rate) + 1) % RATES.length];

function onStatus(status: AudioStatus) {
	const track = state.track;
	if (!track || unresolved) return;
	if (pending) {
		// the new source loaded: seek, then play. before that, nothing it says is about it
		if (pending.replaced && status.isLoaded) onLoaded();
		if (pending) return;
	}
	if (status.didJustFinish) {
		set({
			playing: false,
			loading: false,
			position: 0,
			positions: remember(keyOf(track), null)
		});
		track.onEnd?.();
		// nothing else started: the bar goes away
		if (state.track === track) stop();
		return;
	}
	if (status.error) {
		set({ playing: false, loading: false, error: status.error });
		return;
	}
	if (status.playing && !started) {
		started = true;
		heard.add(keyOf(track));
		track.onStart?.();
	}
	set({
		playing: status.playing,
		// asked to play and not playing yet, or stalled
		loading: status.playing ? status.isBuffering : state.loading,
		position: status.currentTime
	});
}

/**
 * The player itself, mounted once in the root layout. Stops when the profile changes (direct
 * message notes are fetched with its token).
 */
export function VoicePlayerHost() {
	const audio = useAudioPlayer(null, { updateInterval: 250 });
	const { profileKey } = useSession();
	useEffect(() => {
		player = audio;
		const subscription = audio.addListener('playbackStatusUpdate', onStatus);
		return () => {
			subscription.remove();
			if (player === audio) player = null;
		};
	}, [audio]);
	useEffect(() => () => stop(), [profileKey]);
	return null;
}
