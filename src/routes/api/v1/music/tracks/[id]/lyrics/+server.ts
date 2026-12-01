import type { RequestHandler } from './$types';
import { fail, rateLimit, requireAccount, v1 } from '#lib/server/api.js';
import { lyricsOf } from '#lib/server/lyrics.js';
import { getTrack, parseTrackId, requireMusic } from '#lib/server/music.js';

const LYRICS_PER_MINUTE = 20;

/**
 * The lyrics LRCLIB has for a track, for the picker where an author chooses the lines to show on
 * their post: `{ plain, synced }`, both null when it has none. People only (a bot is refused, so
 * this isn't a lyrics API), rate limited. Posts keep at most 4 lines of them.
 */
export const GET: RequestHandler = v1(async ({ locals, params }) => {
	const { user } = requireAccount(locals);
	requireMusic();
	const id = parseTrackId(params.id) ?? fail(404, 'Song not found');
	rateLimit(
		`music-lyrics:${user.id}`,
		LYRICS_PER_MINUTE,
		60_000,
		'You are loading lyrics too fast'
	);
	const track = await getTrack(id);
	if (!track) fail(404, 'Song not found');
	return lyricsOf(track);
});
