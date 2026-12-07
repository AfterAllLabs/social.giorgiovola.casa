import { Directory, File, Paths } from 'expo-file-system';
import { auth, isUnavailable } from './api';

/**
 * What the reading screens last showed (timelines, profiles, threads, hashtags, notifications),
 * kept on the device so they can still show it when the server can't be reached. Read-only: it is
 * only consulted when a load fails for lack of a connection, never instead of the network.
 *
 * An entry belongs to a profile of a signed-in account on an instance (the token, hashed, and the
 * profile in use) and to a key (the path, with X-Act-As), and only comes back to that same one.
 * Each entry is a JSON file in the app's cache directory, listed in an index with its owner and
 * age; the oldest go past MAX_ENTRIES, any after MAX_AGE_MS, and an account's go when it signs out.
 */

/** whose entry: an account (server and token, hashed) and the profile it was acting as */
export type Owner = { account: string; profile: string };

type IndexEntry = { account: string; savedAt: number };
type Stored<T> = { owner: string; key: string; savedAt: number; data: T };

const MAX_ENTRIES = 200;
const MAX_AGE_MS = 7 * 24 * 60 * 60_000;
/** a list changing several times in a row (a like, a new post) is written once */
const WRITE_DELAY_MS = 1500;

const dir = () => new Directory(Paths.cache, 'offline');
const indexFile = () => new File(dir(), 'index.json');

/** a fast non-cryptographic hash (cyrb53): file names, and tokens never kept as they are */
function hash(text: string) {
	let h1 = 0xdeadbeef;
	let h2 = 0x41c6ce57;
	for (let i = 0; i < text.length; i++) {
		const ch = text.charCodeAt(i);
		h1 = Math.imul(h1 ^ ch, 2654435761);
		h2 = Math.imul(h2 ^ ch, 1597334677);
	}
	h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
	h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
	return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** an account on this device, as it is known to the cache */
export const accountId = (server: string, token: string) => hash(`${server}\n${token}`);

/** the profile in use (null signed out, or before /me answered) */
export function currentOwner(): Owner | null {
	if (!auth.server || !auth.token || !auth.profile) return null;
	return { account: accountId(auth.server, auth.token), profile: auth.profile };
}

const ownerText = (owner: Owner) => `${owner.account}|${owner.profile}`;
const fileName = (owner: Owner, key: string) => `${hash(`${ownerText(owner)}\n${key}`)}.json`;

let index: Record<string, IndexEntry> | null = null;
// the accounts still signed in (null: not known yet): a write that was already on its way when its
// account signed out doesn't bring its entry back
let signedIn: string[] | null = null;
let loading: Promise<Record<string, IndexEntry>> | null = null;
// disk work goes out one step at a time, so an older write never lands after a newer one
let queue = Promise.resolve();
const enqueue = (step: () => Promise<void> | void) => {
	queue = queue.then(step).catch(() => {});
	return queue;
};
const pending = new Map<
	string,
	{ timer: ReturnType<typeof setTimeout>; flush: () => Promise<void> }
>();

function remove(name: string) {
	try {
		const f = new File(dir(), name);
		if (f.exists) f.delete();
	} catch {
		// already gone
	}
}

function readIndex() {
	if (index) return Promise.resolve(index);
	loading ??= (async () => {
		let all: Record<string, IndexEntry> = {};
		try {
			const d = dir();
			if (!d.exists) d.create({ intermediates: true, idempotent: true });
			const f = indexFile();
			if (f.exists) all = JSON.parse(await f.text()) ?? {};
		} catch {
			// unreadable: start over
		}
		for (const [name, entry] of Object.entries(all))
			if (typeof entry?.savedAt !== 'number' || Date.now() - entry.savedAt > MAX_AGE_MS) {
				remove(name);
				delete all[name];
			}
		index = all;
		return all;
	})();
	return loading;
}

let indexTimer: ReturnType<typeof setTimeout> | null = null;
function saveIndex() {
	if (indexTimer) return;
	indexTimer = setTimeout(() => {
		indexTimer = null;
		const json = JSON.stringify(index ?? {});
		enqueue(async () => {
			const f = indexFile();
			if (!f.exists) f.create({ intermediates: true });
			await f.write(json);
		});
	}, 500);
}

async function write(owner: Owner, key: string, data: unknown) {
	const all = await readIndex();
	const name = fileName(owner, key);
	const savedAt = Date.now();
	const stored: Stored<unknown> = { owner: ownerText(owner), key, savedAt, data };
	const json = JSON.stringify(stored);
	await enqueue(async () => {
		const f = new File(dir(), name);
		if (!f.exists) f.create({ intermediates: true });
		await f.write(json);
	});
	if (signedIn && !signedIn.includes(owner.account)) {
		await enqueue(() => remove(name));
		return;
	}
	all[name] = { account: owner.account, savedAt };
	// past the limit, the entries read longest ago go
	const names = Object.keys(all);
	if (names.length > MAX_ENTRIES)
		for (const old of names
			.sort((a, b) => all[a].savedAt - all[b].savedAt)
			.slice(0, names.length - MAX_ENTRIES)) {
			remove(old);
			delete all[old];
		}
	saveIndex();
}

/**
 * Keeps `data` as what `key` showed for `owner` (by default the profile in use), shortly after,
 * off the screen's way. A newer call for the same key before then replaces it.
 */
export function remember(key: string, data: unknown, owner = currentOwner()) {
	if (!owner) return;
	const id = `${ownerText(owner)}\n${key}`;
	const before = pending.get(id);
	if (before) clearTimeout(before.timer);
	const flush = () => {
		clearTimeout(timer);
		pending.delete(id);
		return write(owner, key, data).catch(() => {});
	};
	const timer = setTimeout(flush, WRITE_DELAY_MS);
	pending.set(id, { timer, flush });
}

/** What `key` last showed for `owner`, with when it was saved; null if nothing (or too old). */
export async function recall<T>(
	key: string,
	owner = currentOwner()
): Promise<{ data: T; savedAt: number } | null> {
	if (!owner) return null;
	// not written yet: that's the newest
	const id = `${ownerText(owner)}\n${key}`;
	await pending.get(id)?.flush();
	const all = await readIndex();
	const name = fileName(owner, key);
	if (!all[name]) return null;
	try {
		const stored = JSON.parse(await new File(dir(), name).text()) as Stored<T>;
		// a hash collision, however unlikely, must not show another profile's data
		if (stored.owner !== ownerText(owner) || stored.key !== key) return null;
		if (Date.now() - stored.savedAt > MAX_AGE_MS) return null;
		return { data: stored.data, savedAt: stored.savedAt };
	} catch {
		return null;
	}
}

/**
 * Loads `key` with `load`, keeping what it answers; when the server can't be reached, answers
 * what was kept instead (`saved`: when), or throws the error if nothing was.
 */
export async function withOffline<T>(
	key: string,
	load: () => Promise<T>
): Promise<{ data: T; saved: number | null }> {
	// the profile at the start: a switch while the request is out mustn't file it under the new one
	const owner = currentOwner();
	try {
		const data = await load();
		remember(key, data, owner);
		return { data, saved: null };
	} catch (e) {
		if (!isUnavailable(e)) throw e;
		const kept = await recall<T>(key, owner);
		if (!kept) throw e;
		return { data: kept.data, saved: kept.savedAt };
	}
}

/** Drops everything kept for accounts other than `keep` (signed out, removed, another instance). */
export async function forgetAccountsExcept(keep: string[]) {
	signedIn = keep;
	for (const [id, entry] of pending)
		if (!keep.some((account) => id.startsWith(`${account}|`))) {
			clearTimeout(entry.timer);
			pending.delete(id);
		}
	const all = await readIndex();
	let changed = false;
	for (const [name, entry] of Object.entries(all))
		if (!keep.includes(entry.account)) {
			changed = true;
			delete all[name];
			enqueue(() => remove(name));
		}
	if (changed) saveIndex();
}
