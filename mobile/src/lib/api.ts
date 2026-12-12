import { File, UploadType } from 'expo-file-system';
import type { Page } from './types';
import { uploadable } from './uploadFormat';

// which instance and token requests use, and the profile the token acts as (what the offline
// cache files answers under). set by the session (src/lib/session.tsx)
export const auth: { server: string; token: string | null; profile: string | null } = {
	server: '',
	token: null,
	profile: null
};

/** what a write that can't reach the server says: it isn't kept to send later */
export const OFFLINE_MESSAGE = "You're offline: connect to the internet and try again.";

// whether the last request found the server unreachable. while it is, requests give up sooner,
// so a screen falls back to what it saved (and a write fails) without a long wait
let unreachable = false;
export const isUnreachable = () => unreachable;
export const setReachable = (reachable: boolean) => (unreachable = !reachable);

/** whether `e` is the server being out of reach (no connection, or a proxy with nothing behind) */
export const isUnavailable = (e: unknown) =>
	e instanceof ApiError && (e.status === 0 || (e.status >= 502 && e.status <= 504));

/** called when a request made with the current token answers 401: the token is gone */
let onUnauthorized: ((token: string) => void) | null = null;
export const setUnauthorizedHandler = (fn: typeof onUnauthorized) => (onUnauthorized = fn);

export class ApiError extends Error {
	status: number;
	body: Record<string, unknown>;
	constructor(status: number, message: string, body: Record<string, unknown> = {}) {
		super(message);
		this.status = status;
		this.body = body;
	}
}

type Options = {
	method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
	/** sent as JSON */
	body?: unknown;
	/** a raw body (an image) with its content type, instead of `body` */
	raw?: { data: Blob; type: string };
	/** another instance or token than the current ones (signing in, other accounts) */
	server?: string;
	token?: string | null;
	/**
	 * Act as this other profile of the account for this request only (X-Act-As), without
	 * switching the profile in use. Never sent to auth/ calls.
	 */
	as?: string | null;
	signal?: AbortSignal;
};

/**
 * What this build supports, sent with every request: without `voice-notes` or `songs` the server
 * fills the text of voice notes and songs with a fallback for builds that can't show them
 * (/api.txt). No spaces: it is also a query parameter (the event stream).
 */
export const CLIENT_FEATURES = 'voice-notes,songs';

/** Calls /api/v1/<path>. Throws ApiError with the server's message. */
export async function api<T = unknown>(path: string, options: Options = {}): Promise<T> {
	const server = options.server ?? auth.server;
	const token = options.token === undefined ? auth.token : options.token;
	const method = options.method ?? 'GET';
	const headers: Record<string, string> = {
		Accept: 'application/json',
		'X-Client-Features': CLIENT_FEATURES
	};
	if (token) headers.Authorization = `Bearer ${token}`;
	if (options.as && !path.startsWith('auth/')) headers['X-Act-As'] = options.as;
	// every write needs a Content-Type, even without a body
	if (method !== 'GET') headers['Content-Type'] = options.raw?.type ?? 'application/json';
	let res: Response;
	// a server that never answers shouldn't leave a spinner forever (uploads get longer)
	const controller = new AbortController();
	const timeout = setTimeout(
		() => controller.abort(),
		options.raw ? 120_000 : unreachable ? 10_000 : 30_000
	);
	options.signal?.addEventListener('abort', () => controller.abort());
	try {
		res = await fetch(`${server}/api/v1/${path}`, {
			method,
			headers,
			body: options.raw
				? options.raw.data
				: method === 'GET'
				? undefined
				: JSON.stringify(options.body ?? {}),
			signal: controller.signal
		});
	} catch (e) {
		// aborted by the caller: its own business. by the timeout: the server is unreachable
		if ((e as Error).name === 'AbortError' && options.signal?.aborted) throw e;
		unreachable = true;
		throw new ApiError(0, method === 'GET' ? 'Could not reach the server.' : OFFLINE_MESSAGE);
	} finally {
		clearTimeout(timeout);
	}
	unreachable = res.status >= 502 && res.status <= 504;
	if (res.status === 204) return undefined as T;
	const text = await res.text();
	let data: unknown = null;
	try {
		data = text ? JSON.parse(text) : null;
	} catch {
		// the plain-text 403 that comes before the API, or a proxy's error page
	}
	if (!res.ok) {
		if (res.status === 401 && token && token === auth.token) onUnauthorized?.(token);
		const body = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
		const message =
			typeof body.error === 'string'
				? body.error
				: unreachable
				? 'Could not reach the server: try again later.'
				: `Request failed (${res.status}).`;
		throw new ApiError(res.status, message, body);
	}
	return data as T;
}

/** Adds query parameters to a path, skipping empty ones. */
export function withQuery(
	path: string,
	params: Record<string, string | number | null | undefined>
) {
	const query = Object.entries(params)
		.filter(([, v]) => v !== null && v !== undefined && v !== '')
		.map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
		.join('&');
	return query ? `${path}${path.includes('?') ? '&' : '?'}${query}` : path;
}

export const getPage = <T>(
	path: string,
	cursor?: string | null,
	limit?: number,
	as?: string | null
) => api<Page<T>>(withQuery(path, { cursor, limit }), { as });

export const errorMessage = (e: unknown) =>
	e instanceof Error ? e.message : 'Something went wrong.';

/**
 * Uploads a picked image (POST /uploads, raw bytes) and answers its upload id. A file on the
 * device goes out from disk through expo-file-system, like voice notes: reading it into a Blob
 * first (fetch(uri).blob()) gives Expo Go a Blob that XMLHttpRequest can't send, and the server
 * gets no image. Anything else (a content:// URI) goes through XMLHttpRequest, which can report
 * how much of the body went out where fetch can't.
 */
export async function uploadImage(
	image: { uri: string; mimeType?: string | null },
	options: {
		/** share uploaded, 0 to 1 */
		onProgress?: (share: number) => void;
		server?: string;
		token?: string | null;
		/** the profile the upload belongs to (a staged upload is the uploading profile's) */
		as?: string | null;
	} = {}
) {
	const server = options.server ?? auth.server;
	const token = options.token === undefined ? auth.token : options.token;
	const headers: Record<string, string> = { Accept: 'application/json' };
	if (token) headers.Authorization = `Bearer ${token}`;
	if (options.as) headers['X-Act-As'] = options.as;
	const answer = (status: number, text: string) => {
		let body: Record<string, unknown> = {};
		try {
			body = JSON.parse(text) ?? {};
		} catch {
			// a proxy's error page
		}
		if (status >= 200 && status < 300 && typeof body.id === 'string') return body.id;
		if (status === 401 && token && token === auth.token) onUnauthorized?.(token);
		const message = typeof body.error === 'string' ? body.error : `Request failed (${status}).`;
		throw new ApiError(status, message, body);
	};

	// a format the server can't decode (HEIC from the iOS camera) goes up as a JPEG
	image = await uploadable(image);
	if (image.uri.startsWith('file://')) {
		const file = new File(image.uri);
		if (!file.exists) throw new ApiError(0, 'The image is no longer on this device.');
		const size = file.size || 0;
		const type = image.mimeType || file.type || 'image/jpeg';
		let res;
		try {
			res = await file.upload(`${server}/api/v1/uploads`, {
				httpMethod: 'POST',
				uploadType: UploadType.BINARY_CONTENT,
				mimeType: type,
				headers: { ...headers, 'Content-Type': type },
				onProgress: (p) => size && options.onProgress?.(Math.min(1, p.bytesSent / size))
			});
		} catch {
			throw new ApiError(0, 'Could not reach the server.');
		}
		return answer(res.status, res.body);
	}

	let data: Blob;
	try {
		data = await (await fetch(image.uri)).blob();
	} catch {
		throw new ApiError(0, 'The image is no longer on this device.');
	}
	return new Promise<string>((resolve, reject) => {
		const xhr = new XMLHttpRequest();
		xhr.open('POST', `${server}/api/v1/uploads`);
		for (const [name, value] of Object.entries(headers)) xhr.setRequestHeader(name, value);
		xhr.setRequestHeader('Content-Type', image.mimeType || data.type || 'image/jpeg');
		xhr.timeout = 120_000;
		xhr.upload.onprogress = (e) => {
			if (e.lengthComputable && e.total > 0) options.onProgress?.(e.loaded / e.total);
		};
		xhr.onload = () => {
			try {
				resolve(answer(xhr.status, xhr.responseText));
			} catch (e) {
				reject(e);
			}
		};
		xhr.onerror = xhr.ontimeout = () => {
			unreachable = true;
			reject(new ApiError(0, OFFLINE_MESSAGE));
		};
		xhr.send(data);
	});
}

/** The body of PUT /me/avatar and the like: the raw image. */
export async function imageBody(image: { uri: string; mimeType?: string | null }) {
	image = await uploadable(image);
	const data = await (await fetch(image.uri)).blob();
	return { data, type: image.mimeType || data.type || 'image/jpeg' };
}

/** A path on the instance (an upload, an avatar) as a full URL. */
export const assetUrl = (path: string) => (/^https?:\/\//.test(path) ? path : auth.server + path);

export const avatarUrl = (user: { username: string; avatar: string | null }, size = 96) =>
	user.avatar ? assetUrl(user.avatar) : `${auth.server}/avatar/${user.username}.png?size=${size}`;

/**
 * An image of the instance (an upload, an avatar, a link preview) with the token: message images
 * need it, and on a members-only instance every image does. Never sent to another host.
 */
export function instanceImage(path: string) {
	const uri = assetUrl(path);
	const ours = uri.startsWith(`${auth.server}/`);
	return {
		uri,
		headers: auth.token && ours ? { Authorization: `Bearer ${auth.token}` } : undefined
	};
}

export const avatarImage = (user: { username: string; avatar: string | null }, size = 96) =>
	instanceImage(avatarUrl(user, size));
