import { browser } from '$app/env';
import {
	FROM_CACHE_HEADER,
	clearOfflineCaches,
	readOfflineSession,
	writeOfflineSession
} from './offlineCache.js';

/*
 * reading offline: the service worker keeps copies of the reading pages for the signed-in reader
 * (#lib/offlineCache.ts). this side says whose they are, notices when a page shows them, and
 * gives writes a clear error instead of a generic one
 */

export const OFFLINE_MESSAGE = "You're offline. Try again when you're back online.";
export const UNREACHABLE_MESSAGE =
	"Couldn't reach the server. Check your connection and try again.";

/** `saved`: what's on screen came from the offline copies (ConnectionStatus says so). */
export const offline = $state({ saved: false });

/** The browser says there's no network. */
export const isOffline = () => browser && navigator.onLine === false;

/** The message for a request that never got an answer. */
export const unreachable = () => (isOffline() ? OFFLINE_MESSAGE : UNREACHABLE_MESSAGE);

/** Notes whether an API answer came from the offline copies or the network. */
export function noteResponse(res: Response) {
	if (!browser) return;
	const from = res.headers.get(FROM_CACHE_HEADER);
	if (from === '1') offline.saved = true;
	// an answer from the server: back online
	else if (!from) offline.saved = false;
}

const supported = () => browser && 'caches' in window;

/**
 * Keeps the offline copies to the profile in use: none while signed out, and none of another
 * account (its profiles share them, keyed by profile). Runs on every change of the profile.
 */
export async function syncOfflineSession(
	user: { id: number | string; username: string; owner_id: number | string | null } | null
) {
	if (!supported()) return;
	try {
		if (!user) {
			await clearOfflineCaches();
			return;
		}
		const account = String(user.owner_id ?? user.id);
		const current = await readOfflineSession();
		if (current?.account !== account) await clearOfflineCaches();
		if (current?.account !== account || current.profile !== user.username.toLowerCase())
			await writeOfflineSession({ account, profile: user.username.toLowerCase() });
	} catch {
		// storage blocked or full: nothing is kept offline
	}
}

/** Logging out: nothing read here stays on the device. */
export async function forgetOffline() {
	if (!supported()) return;
	await clearOfflineCaches().catch(() => {});
}
