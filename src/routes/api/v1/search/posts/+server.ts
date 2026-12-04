import type { RequestHandler } from './$types';
import {
	fail,
	offsetPage,
	offsetParams,
	rateLimit,
	requireUser,
	usernameParam,
	v1
} from '#lib/server/api.js';
import { searchPosts } from '#lib/server/search.js';

// a substring match reads every post, so a profile gets a few a second, not a flood
const SEARCHES_PER_MINUTE = 60;

/**
 * Posts and replies whose text contains `?q=` (case insensitive, up to 64 characters), newest
 * first; `?user=` keeps to one profile's. Paginated (`?limit=` default 20, at most 100). Signed in
 * only, like the rest of search. An empty q gives an empty page.
 */
export const GET: RequestHandler = v1(async ({ locals, url }) => {
	const user = requireUser(locals);
	rateLimit(`post-search:${user.id}`, SEARCHES_PER_MINUTE, 60_000, 'You are searching too fast');
	const { limit, offset } = offsetParams(url);
	const author = url.searchParams.get('user');
	const rows =
		(await searchPosts(
			url.searchParams.get('q') ?? '',
			author ? usernameParam(author) : null,
			user,
			limit,
			offset
		)) ?? fail(404, 'User not found');
	return offsetPage(rows, limit, offset);
});
