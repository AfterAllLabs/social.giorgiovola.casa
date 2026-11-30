import type { RequestHandler } from './$types';
import { fail, v1 } from '#lib/server/api.js';
import { LRU } from '#lib/server/cache.js';
import { cardFor, cardResponse } from '#lib/server/cardRenders.js';
import { getPost } from '#lib/server/feeds.js';
import { renderSharePostCard } from '#lib/server/socialCard.js';
import { parseId } from '#lib/server/validation.js';

// Uint8Array<ArrayBuffer> rather than Buffer: Response only accepts ArrayBuffer-backed views
const cache = new LRU<Uint8Array<ArrayBuffer>>(200);

/** A shareable PNG card of a post with the SGC logo and branding. */
export const GET: RequestHandler = v1(async ({ params, getClientAddress }) => {
	const id = parseId(params.id);
	if (id === null) fail(404, 'Post not found');
	const post = await getPost(id, null);
	if (!post) fail(404, 'Post not found');

	// keyed on everything drawn, so an edit, a rename or new counts never get a stale card
	return cardResponse(
		await cardFor(cache, JSON.stringify(post), getClientAddress, () => renderSharePostCard(post)),
		`sgc-${post.user.username}-${post.id}.png`
	);
});
