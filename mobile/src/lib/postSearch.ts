import { useEffect, useState } from 'react';
import { withQuery } from './api';

/** the API finds nothing below this (a trigram: the server's post search index) */
export const MIN_POST_QUERY = 3;

/**
 * GET /search/posts for `q` (in `user`'s posts and replies when given), or null when `q` is too
 * short to search.
 */
export function postSearchPath(q: string, user?: string) {
	const query = q.trim();
	if ([...query].length < MIN_POST_QUERY) return null;
	return withQuery('search/posts', { q: query, user });
}

/** `value`, once it stopped changing for `ms` (typing in a search field) */
export function useSettled(value: string, ms = 300) {
	const [settled, setSettled] = useState(value);
	useEffect(() => {
		const timer = setTimeout(() => setSettled(value), value ? ms : 0);
		return () => clearTimeout(timer);
	}, [value, ms]);
	return settled;
}
