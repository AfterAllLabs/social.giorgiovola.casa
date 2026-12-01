import type { RequestHandler } from './$types';
import { fail, rateLimit, requireUser, v1 } from '#lib/server/api.js';
import { getTrack, requireMusic, resolveTrackLink, toResult } from '#lib/server/music.js';

/**
 * The track a Deezer link points to (`?url=`): a deezer.com track link or a link.deezer.com short
 * link, as pasted from the Deezer app. 404 when it isn't a track link.
 */
export const GET: RequestHandler = v1(async ({ locals, url }) => {
	const user = requireUser(locals);
	requireMusic();
	const link = url.searchParams.get('url');
	if (!link) fail(400, 'Missing url');
	rateLimit(`music-lookup:${user.id}`, 60, 60_000, 'You are looking up songs too fast');
	const id = await resolveTrackLink(link);
	if (id === null) fail(404, 'That is not a link to a Deezer track');
	const track = await getTrack(id);
	return track ? toResult(track) : fail(404, 'Song not found');
});
