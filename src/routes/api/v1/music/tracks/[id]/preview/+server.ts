import type { RequestHandler } from './$types';
import { fail, rateLimit, v1 } from '#lib/server/api.js';
import { clientIp } from '#lib/server/ratelimit.js';
import { freshPreview, parseTrackId, requireMusic } from '#lib/server/music.js';

/**
 * Redirects to a fresh 30 second preview of the track (an MP3 on Deezer's CDN whose URL expires
 * after a few minutes, so it is never stored: ask when the listener presses play). 404 when the
 * track has no preview. Anyone who can read the instance can ask, signed in or not, because the
 * audio element of a page can't send a token.
 */
export const GET: RequestHandler = v1(async ({ locals, params, getClientAddress }) => {
	requireMusic();
	const id = parseTrackId(params.id) ?? fail(404, 'No preview');
	const ip = clientIp(getClientAddress);
	const who = locals.user ? `user:${locals.user.id}` : ip ? `ip:${ip}` : 'anonymous';
	// the shared bucket of visitors we can't tell apart is much wider
	rateLimit(`music-preview:${who}`, who === 'anonymous' ? 1000 : 120, 60_000, 'Too many previews');
	const url = await freshPreview(id);
	if (!url) fail(404, 'No preview');
	return new Response(null, {
		status: 302,
		headers: { Location: url, 'Cache-Control': 'private, max-age=120' }
	});
});
