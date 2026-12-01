import type { RequestHandler } from './$types';
import { fail, rateLimit, requireUser, v1 } from '#lib/server/api.js';
import { getTrack, parseTrackId, requireMusic, toResult } from '#lib/server/music.js';

const LOOKUPS_PER_MINUTE = 60;

/** One track by its Deezer id. */
export const GET: RequestHandler = v1(async ({ locals, params }) => {
	const user = requireUser(locals);
	requireMusic();
	const id = parseTrackId(params.id) ?? fail(404, 'Song not found');
	rateLimit(
		`music-lookup:${user.id}`,
		LOOKUPS_PER_MINUTE,
		60_000,
		'You are looking up songs too fast'
	);
	const track = await getTrack(id);
	return track ? toResult(track) : fail(404, 'Song not found');
});
