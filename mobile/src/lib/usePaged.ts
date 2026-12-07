import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage, getPage, isUnavailable } from './api';
import { useBus } from './bus';
import { currentOwner, recall, remember } from './offline';
import { useSession } from './session';

/** how many of a list's items are kept for offline reading */
const SAVED_ITEMS = 60;

/**
 * A paginated list ({ items, next_cursor }) of `path`, reloaded when the path or the profile in
 * use changes and when the stream reconnects. `key` tells repeated items apart across pages.
 *
 * With `offline`, what the list shows (up to SAVED_ITEMS) is kept on the device, and shown when
 * the server can't be reached: `offline` is then true and the list doesn't page further.
 */
export function usePaged<T>(
	path: string | null,
	key: (item: T) => string | number,
	limit?: number,
	/** the screen's context profile: the list is read as it (X-Act-As) */
	as?: string | null,
	options: { offline?: boolean } = {}
) {
	const { profileKey } = useSession();
	const [items, setItems] = useState<T[]>([]);
	const [loading, setLoading] = useState(!!path);
	const [refreshing, setRefreshing] = useState(false);
	const [error, setError] = useState<string | null>(null);
	// the last load couldn't reach the server: what shows is what was saved (or already shown)
	const [offline, setOffline] = useState(false);
	const next = useRef<string | null>(null);
	const busy = useRef(false);
	// a load that finishes after the list moved on is dropped
	const run = useRef(0);
	const keyRef = useRef(key);
	keyRef.current = key;
	const itemsRef = useRef(items);
	itemsRef.current = items;
	const saveKey = options.offline && path ? `list ${as ?? ''} ${limit ?? ''} ${path}` : null;

	const load = useCallback(
		async (quiet = false) => {
			if (!path) return;
			const id = ++run.current;
			if (!quiet) setLoading(true);
			// the profile at the start: what comes back belongs to it
			const owner = currentOwner();
			try {
				const page = await getPage<T>(path, null, limit, as);
				if (id !== run.current) return;
				next.current = page.next_cursor;
				setItems(page.items);
				setError(null);
				setOffline(false);
			} catch (e) {
				if (id !== run.current) return;
				if (saveKey && isUnavailable(e)) {
					// keep what shows (a refresh offline); else what was saved
					if (itemsRef.current.length) {
						setOffline(true);
						return;
					}
					const saved = await recall<T[]>(saveKey, owner);
					if (id !== run.current) return;
					if (saved) {
						next.current = null;
						setItems(saved.data);
						setError(null);
						setOffline(true);
						return;
					}
				}
				setError(errorMessage(e));
			} finally {
				if (id === run.current) {
					setLoading(false);
					setRefreshing(false);
				}
			}
		},
		[path, limit, as, saveKey]
	);

	// a new list (path or profile) starts out loading in the same render: an error or items left
	// from the one before would otherwise show for a frame before the effect below runs
	const listKey = path && profileKey ? `${profileKey} ${as ?? ''} ${path}` : null;
	const [shownKey, setShownKey] = useState(listKey);
	if (shownKey !== listKey) {
		setShownKey(listKey);
		setItems([]);
		setError(null);
		setOffline(false);
		setLoading(!!path);
	}

	useEffect(() => {
		next.current = null;
		// screens mount under the start-up overlay before the stored session is read: without a
		// profile yet the request would go out without a token and answer 401
		if (!listKey) return;
		load();
	}, [load, listKey]);

	// what shows, saved as it changes (pages, new posts, likes), but not what came from the save
	useEffect(() => {
		if (!saveKey || offline || loading || error || shownKey !== listKey) return;
		remember(saveKey, items.slice(0, SAVED_ITEMS));
	}, [saveKey, items, offline, loading, error, shownKey, listKey]);

	useBus('stream_open', () => load(true));

	const loadMore = useCallback(async () => {
		if (!path || !next.current || busy.current) return;
		busy.current = true;
		const id = run.current;
		try {
			const page = await getPage<T>(path, next.current, limit, as);
			if (id !== run.current) return;
			next.current = page.next_cursor;
			setItems((now) => {
				const seen = new Set(now.map(keyRef.current));
				return [...now, ...page.items.filter((item) => !seen.has(keyRef.current(item)))];
			});
		} catch (e) {
			// offline: stop at what shows rather than trying at every scroll; a reload starts over
			if (id === run.current && saveKey && isUnavailable(e)) {
				next.current = null;
				setOffline(true);
			}
			// otherwise scrolling again retries
		} finally {
			busy.current = false;
		}
	}, [path, limit, as, saveKey]);

	const refresh = useCallback(() => {
		setRefreshing(true);
		load(true);
	}, [load]);

	return { items, setItems, loading, refreshing, error, offline, refresh, loadMore, reload: load };
}
