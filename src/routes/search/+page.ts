import type { PageLoad } from './$types';
import type { Page } from '#lib/api.js';
import { apiGet, loadAs } from '#lib/apiLoad.js';
import { cachedPage } from '#lib/pageCache.js';
import type { HashtagResult, Post, UserResult } from '#lib/types.js';

const MAX_RESULTS = 20;
const POSTS_PAGE_SIZE = 10;

// universal, so back and forward can show it from the cache (#lib/pageCache.ts)
export const load = (async ({ fetch, url, parent, depends }) => {
	depends('app:posts');
	return cachedPage(url, async () => {
		const q = (url.searchParams.get('q') ?? '').trim();
		const as = await loadAs(url, parent);
		// "#…" and "@…" only look for hashtags and people; anything else looks in posts too, from
		// 3 characters (the API finds nothing below)
		const source =
			[...q].length >= 3 && !/^[#@]/.test(q)
				? `/api/v1/search/posts?q=${encodeURIComponent(q)}&limit=${POSTS_PAGE_SIZE}`
				: null;
		// signed in only, like the API: anonymous visitors go to the login page
		const [found, posts] = await Promise.all([
			apiGet<{ query: string; users: UserResult[]; hashtags: HashtagResult[] }>(
				fetch,
				`/search?q=${encodeURIComponent(q)}&limit=${MAX_RESULTS}`,
				{ as }
			),
			source
				? apiGet<Page<Post>>(fetch, source.slice('/api/v1'.length), { as })
				: { items: [], next_cursor: null }
		]);
		return { ...found, posts: posts.items, next: posts.next_cursor, source };
	});
}) satisfies PageLoad;
