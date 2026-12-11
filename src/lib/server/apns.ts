import { createPrivateKey, createSign, type KeyObject } from 'node:crypto';
import { connect, constants, type ClientHttp2Session } from 'node:http2';
import { APNS_KEY, APNS_KEY_ID } from '$app/env/private';
import { appleAppIds } from './appLinks.js';

/**
 * Apple Push Notification service: push notifications for the iOS app. Talks to Apple directly
 * with the .p8 key in APNS_KEY (token auth), so no other service sees them. The team and bundle
 * id come from the first app in APPLE_APP_IDS (TEAMID.bundle.id).
 */

const app = (() => {
	const first = appleAppIds()[0];
	const dot = first?.indexOf('.') ?? -1;
	return first && dot > 0 && dot < first.length - 1
		? { team: first.slice(0, dot), topic: first.slice(dot + 1) }
		: null;
})();

// validated in src/env.ts
const key: KeyObject | null = APNS_KEY && APNS_KEY_ID && app ? createPrivateKey(APNS_KEY) : null;
if (!key && (APNS_KEY || APNS_KEY_ID))
	console.warn('push: iOS push disabled — APNS_KEY, APNS_KEY_ID and APPLE_APP_IDS must all be set');

export const apnsConfigured = () => key !== null;

const HOSTS = {
	// App Store and TestFlight builds
	production: 'https://api.push.apple.com',
	// builds from Xcode (development provisioning profiles)
	sandbox: 'https://api.sandbox.push.apple.com'
} as const;
type Environment = keyof typeof HOSTS;

// Apple wants the token reused for 20 to 60 minutes: a new one more often than every 20 is refused
let jwt: { value: string; at: number } | null = null;

function authToken() {
	if (jwt && Date.now() - jwt.at < 40 * 60_000) return jwt.value;
	const header = Buffer.from(JSON.stringify({ alg: 'ES256', kid: APNS_KEY_ID })).toString(
		'base64url'
	);
	const claims = Buffer.from(
		JSON.stringify({ iss: app!.team, iat: Math.floor(Date.now() / 1000) })
	).toString('base64url');
	// JWTs carry the raw r||s signature, not DER
	const signature = createSign('SHA256')
		.update(`${header}.${claims}`)
		.sign({ key: key!, dsaEncoding: 'ieee-p1363' }, 'base64url');
	jwt = { value: `${header}.${claims}.${signature}`, at: Date.now() };
	return jwt.value;
}

// one HTTP/2 connection per host, kept open as Apple asks, and opened again once it closes
const sessions: Partial<Record<Environment, ClientHttp2Session>> = {};

function session(env: Environment) {
	const open = sessions[env];
	if (open && !open.closed && !open.destroyed) return open;
	const created = connect(HOSTS[env]);
	created.on('error', (e) => console.error('push: apns connection', env, e));
	const forget = () => {
		if (sessions[env] === created) delete sessions[env];
	};
	created.on('close', forget);
	created.on('goaway', forget);
	// idle connections aren't kept: pushes come in bursts
	created.setTimeout(10 * 60_000, () => created.close());
	created.unref();
	sessions[env] = created;
	return created;
}

function post(env: Environment, token: string, headers: Record<string, string>, body: string) {
	return new Promise<{ status: number; reason: string }>((resolve, reject) => {
		const req = session(env).request({
			[constants.HTTP2_HEADER_METHOD]: 'POST',
			[constants.HTTP2_HEADER_PATH]: `/3/device/${token}`,
			authorization: `bearer ${authToken()}`,
			'content-type': 'application/json',
			...headers
		});
		let status = 0;
		let data = '';
		req.setEncoding('utf8');
		req.setTimeout(15_000, () => req.close(constants.NGHTTP2_CANCEL));
		req.on('response', (h) => (status = Number(h[constants.HTTP2_HEADER_STATUS])));
		req.on('data', (chunk) => (data += chunk));
		req.on('end', () => {
			let reason: string;
			try {
				reason = data ? (JSON.parse(data) as { reason?: string }).reason ?? '' : '';
			} catch {
				reason = data;
			}
			resolve({ status, reason });
		});
		req.on('error', reject);
		// closed without an answer (the timeout above, the connection lost): a no-op after 'end'
		req.on('close', () => reject(new Error('apns: no answer')));
		req.end(body);
	});
}

export type ApnsMessage = {
	title: string;
	body: string;
	/** the web path the notification opens */
	url: string;
	/** a notification with the same tag replaces the one before */
	tag?: string;
	/** messages or the rest, like the Android channels */
	channel: 'messages' | 'activity';
	/** the username of the profile it is for */
	profile?: string;
};

// APNs device tokens: 32 bytes in hex today, longer ones are allowed for the future
export const APNS_TOKEN = /^[0-9a-fA-F]{64,200}$/;

/**
 * Sends one notification to an iPhone or iPad. Answers like sendFcm: 'gone' when the token is gone
 * for good (the app was uninstalled), 'retry' when Apple failed in a way that may pass.
 */
export async function sendApns(
	token: string,
	message: ApnsMessage
): Promise<'sent' | 'gone' | 'retry' | 'failed'> {
	if (!key || !app) return 'sent';
	const payload = JSON.stringify({
		aps: {
			alert: { title: message.title, body: message.body },
			sound: 'default',
			// groups them in the notification center, like the tag does on the website
			...(message.tag ? { 'thread-id': message.tag } : {})
		},
		// expo-notifications hands `body` to the app as the notification's data
		body: { url: message.url, profile: message.profile, tag: message.tag }
	});
	const headers: Record<string, string> = {
		'apns-topic': app.topic,
		'apns-push-type': 'alert',
		'apns-priority': '10',
		// kept a day while the phone is off, like web push and FCM
		'apns-expiration': String(Math.floor(Date.now() / 1000) + 86_400)
	};
	// a later push with the same id replaces the shown one (at most 64 bytes)
	if (message.tag && Buffer.byteLength(message.tag) <= 64)
		headers['apns-collapse-id'] = message.tag;

	// TestFlight and App Store builds have production tokens; a build from Xcode has sandbox ones,
	// which production refuses as BadDeviceToken
	for (const env of ['production', 'sandbox'] as const) {
		const { status, reason } = await post(env, token, headers, payload);
		if (status === 200) return 'sent';
		if (reason === 'BadDeviceToken' && env === 'production') continue;
		// Unregistered (410): the app is gone from that device
		if (status === 410 || reason === 'Unregistered' || reason === 'BadDeviceToken') return 'gone';
		if (reason === 'ExpiredProviderToken' || reason === 'InvalidProviderToken') jwt = null;
		console.error('push: apns send failed', env, status, reason);
		return status === 403 || status === 429 || status >= 500 ? 'retry' : 'failed';
	}
	return 'gone';
}
