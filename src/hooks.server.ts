import type { Handle, ServerInit } from '@sveltejs/kit/hooks';
import { CORS_HEADERS, PREFLIGHT_HEADERS, apiError } from '#lib/server/api.js';
import { authenticate, shareAuth } from '#lib/server/auth.js';
import { PUBLIC_URL } from '$app/env/public';
import { checkLinkPreviewConfig } from '#lib/server/linkPreviews.js';
import { checkStorageConfig } from '#lib/server/storage.js';
import { gate, keepPrivate } from '#lib/server/membersOnly.js';
import { startPushWorker, stopPushWorker } from '#lib/server/pushOutbox.js';
import { startNotificationRetention } from '#lib/server/notificationRetention.js';
import {
	VOICE_NOTES,
	clientFeatures,
	fallbacksFor,
	needsFallback,
	voiceFallbackResponse
} from '#lib/server/voiceFallback.js';

const securityHeaders: Record<string, string> = {
	'X-Content-Type-Options': 'nosniff',
	'X-Frame-Options': 'DENY',
	'Referrer-Policy': 'strict-origin-when-cross-origin'
};

function setHeaders(response: Response, headers: Record<string, string>) {
	try {
		for (const [name, value] of Object.entries(headers)) response.headers.set(name, value);
	} catch {
		// some responses (e.g. Response.redirect) have immutable headers
	}
}

export const init: ServerInit = () => {
	checkStorageConfig();
	checkLinkPreviewConfig();
	// here rather than on import: the build imports this file too, without a database
	startPushWorker();
	startNotificationRetention();
	// adapter-node, once the requests in flight are done after SIGTERM (not emitted by vite dev)
	process.once('sveltekit:shutdown', () => void stopPushWorker());
};

export const handle = (async ({ event, resolve }) => {
	const api = event.url.pathname.startsWith('/api/v1/') || event.url.pathname === '/api/v1';
	event.locals.clientFeatures = clientFeatures(event.request, event.url);

	// CORS preflight: bearer tokens may be used from any origin, cookies never are (see api.ts)
	if (api && event.request.method === 'OPTIONS')
		return new Response(null, { status: 204, headers: PREFLIGHT_HEADERS });

	// MEMBERS_ONLY: signed-out visitors only reach the login pages (src/lib/server/membersOnly.ts)
	let response = (await authenticate(event)) ?? gate(event);
	if (!response) {
		// the session cookie only comes with this server's own web UI, which plays voice notes. It
		// doesn't declare `songs` until it shows them: until then it gets the text line too
		if (event.locals.auth === 'cookie' && !event.locals.clientFeatures.has(VOICE_NOTES))
			event.locals.clientFeatures = new Set([...event.locals.clientFeatures, VOICE_NOTES]);
		response = await shareAuth(event.locals, () => resolve(event));
		// unknown routes and methods under /api/v1 answer with the API's error shape too
		if (
			api &&
			(response.status === 404 || response.status === 405) &&
			!response.headers.get('content-type')?.includes('application/json')
		)
			response = apiError(
				response.status,
				response.status === 404 ? 'No such endpoint' : 'Method not allowed',
				response.headers.get('allow') ? { Allow: response.headers.get('allow')! } : undefined
			);
		keepPrivate(event, response);
		// what a client that predates voice notes or songs shows instead of an empty post
		// (voiceFallback.ts)
		if (event.url.pathname.startsWith('/api/')) {
			const fallbacks = fallbacksFor(event.locals.clientFeatures);
			if (needsFallback(fallbacks)) response = await voiceFallbackResponse(response, fallbacks);
			setHeaders(response, { Vary: 'X-Client-Features, X-Act-As' });
		}
	}

	if (api) setHeaders(response, CORS_HEADERS);
	setHeaders(response, securityHeaders);
	if (PUBLIC_URL?.startsWith('https://'))
		setHeaders(response, { 'Strict-Transport-Security': 'max-age=31536000; includeSubDomains' });
	return response;
}) satisfies Handle;
