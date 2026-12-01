import type { RequestHandler } from './$types';
import { v1 } from '#lib/server/api.js';
import { MAX_BOTS, MAX_PROFILE_UPDATES } from '#lib/server/bots.js';
import { inviteRequired } from '#lib/server/invites.js';
import { getMotd } from '#lib/server/motd.js';
import { membersOnly } from '#lib/server/membersOnly.js';
import { gifConfig } from '#lib/server/gifs.js';
import { musicConfig } from '#lib/server/music.js';
import { LIMITS } from '#lib/server/validation.js';
import { voiceNotesConfig } from '#lib/server/stagedAudio.js';
import { version } from '$app/env';

/** Public facts about this instance: the message of the day, how signing up works, limits. */
export const GET: RequestHandler = v1(async ({ locals }) => ({
	api_version: 1,
	version,
	// a members-only instance keeps even its message of the day to the people signed in
	motd: membersOnly() && !locals.user ? '' : await getMotd(),
	// anyone with an invite can sign up (the very first account needs none)
	registration_open: true,
	invite_required: await inviteRequired(),
	// true: everything but signing in and up needs a token or the session cookie
	members_only: membersOnly(),
	limits: { ...LIMITS, maxBots: MAX_BOTS, maxProfileUpdates: MAX_PROFILE_UPDATES },
	// what clients need to search KLIPY for GIFs themselves, null when GIFs are off
	gifs: gifConfig(),
	// voice note uploads and their limits, null when this server can't process them (no ffmpeg)
	voice_notes: await voiceNotesConfig(),
	// songs from Deezer and their lyrics from LRCLIB, null when songs are off
	music: musicConfig()
}));
