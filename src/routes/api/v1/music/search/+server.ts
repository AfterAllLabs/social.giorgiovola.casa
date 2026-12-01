import type { RequestHandler } from './$types';
import { offsetParams, rateLimit, requireUser, v1 } from '#lib/server/api.js';
import { requireMusic, searchTracks } from '#lib/server/music.js';

const SEARCHES_PER_MINUTE = 30;

/**
 * Searches Deezer's catalogue for tracks: `?q=` (up to 100 characters), `?limit=` (1 to 50, 20 by
 * default) and `?cursor=`. Covers are copied to this server on the way, so a first search for
 * something new takes a moment.
 */
export const GET: RequestHandler = v1(({ locals, url }) => {
	const user = requireUser(locals);
	requireMusic();
	rateLimit(
		`music-search:${user.id}`,
		SEARCHES_PER_MINUTE,
		60_000,
		'You are searching for songs too fast'
	);
	const { limit, offset } = offsetParams(url, 20, 50);
	return searchTracks(url.searchParams.get('q') ?? '', limit, offset);
});
