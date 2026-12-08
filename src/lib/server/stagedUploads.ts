import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
	ImageError,
	POST_IMAGE_SIZE,
	type StoredImage,
	type UploadKind,
	removeUploads,
	sniffImage,
	storeUpload,
	toWebp
} from './images.js';
import { LIMITS } from './validation.js';

/**
 * Images uploaded as soon as they're picked in the composer, so posting only has to store them.
 * They're processed like any upload but kept in a local temporary directory and owned by their
 * uploader until a post or message claims them; unclaimed ones are deleted after a while.
 * Kept in memory: the app runs as a single process (like the rate limits).
 */

// on local disk whatever the storage driver, so a staged image costs nothing in the bucket until
// it's claimed. Named after the app's directory so two instances on one machine don't wipe each
// other's on boot
export const STAGING_DIR = path.join(
	os.tmpdir(),
	`social-staged-${crypto.createHash('sha256').update(process.cwd()).digest('hex').slice(0, 12)}`
);
const TTL_MS = 24 * 60 * 60 * 1000;
// images waiting to be posted, per profile and on the whole server: the upload rate limit alone
// would let one account fill the disk over the TTL
const MAX_PER_USER = 100;
const MAX_TOTAL = 20_000;

type Staged = { userId: number; expires: number };
const staged = new Map<string, Staged>();

export const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const fileOf = (id: string) => path.join(STAGING_DIR, `${id}.webp`);

async function drop(id: string) {
	staged.delete(id);
	await fs.promises.rm(fileOf(id), { force: true }).catch(() => {});
}

// what a previous run left behind can't be claimed any more
export const stagingReady = fs.promises
	.rm(STAGING_DIR, { recursive: true, force: true })
	.then(() => fs.promises.mkdir(STAGING_DIR, { recursive: true }));

setInterval(() => {
	const now = Date.now();
	for (const [id, entry] of staged) if (entry.expires <= now) void drop(id);
}, 10 * 60_000).unref?.();

/** Validates and compresses an image and holds it for `userId`. Returns its id, or the error. */
export async function stageImage(userId: number, file: File): Promise<string | Response> {
	if (file.size > LIMITS.imageBytes) {
		return new Response('Image too big, max size is 10mb', { status: 400 });
	}
	const buffer = Buffer.from(await file.arrayBuffer());
	const ext = sniffImage(buffer);
	if (!ext) {
		return new Response('Unsupported image type, use PNG, JPEG, GIF, WebP, AVIF, BMP, ICO or SVG', {
			status: 400
		});
	}
	let webp: Buffer;
	try {
		webp = await toWebp(buffer, ext, { size: POST_IMAGE_SIZE });
	} catch (e) {
		if (e instanceof ImageError) return new Response(e.message, { status: 400 });
		throw e;
	}
	await stagingReady;
	let mine = 0;
	for (const entry of staged.values()) if (entry.userId === userId) mine++;
	if (mine >= MAX_PER_USER || staged.size >= MAX_TOTAL)
		return new Response('Too many images waiting to be posted, remove some first', { status: 429 });
	const id = crypto.randomUUID();
	// held before it is written, so parallel uploads count against the limits
	staged.set(id, { userId, expires: Date.now() + TTL_MS });
	try {
		await fs.promises.writeFile(fileOf(id), webp);
	} catch (e) {
		await drop(id);
		throw e;
	}
	return id;
}

/** Deletes one of `userId`'s staged images (removed from the composer). False when not found. */
export async function discardStaged(userId: number, id: string): Promise<boolean> {
	if (staged.get(id)?.userId !== userId) return false;
	await drop(id);
	return true;
}

/** The ids sent with a post or message (`uploads`), or the error when they aren't valid. */
export function parseStagedIds(raw: unknown): string[] | Response {
	if (raw === undefined || raw === null) return [];
	const ids = Array.isArray(raw) ? raw : [raw];
	if (!ids.every((id): id is string => typeof id === 'string' && ID_RE.test(id))) {
		return new Response('Invalid uploads', { status: 400 });
	}
	return [...new Set(ids)];
}

/**
 * Checks that every id is one of `userId`'s staged images. Separate from claimStaged so a request
 * can be rejected before anything is moved. 410 tells the client to upload them again.
 */
export function checkStaged(userId: number, ids: string[]): Response | null {
	for (const id of ids) {
		if (staged.get(id)?.userId !== userId) {
			return new Response('An image expired, upload it again', { status: 410 });
		}
	}
	return null;
}

/**
 * Stores staged images as uploads of `kind`, in order, and returns their URL paths and sizes (as
 * saveUpload does), or the 410 when one is gone. Delete them with removeUploads if the post or
 * message they're for then fails.
 */
export async function claimStaged(
	userId: number,
	ids: string[],
	kind: UploadKind = 'uploads'
): Promise<StoredImage[] | Response> {
	const missing = checkStaged(userId, ids);
	if (missing) return missing;
	// taken off the map first, so two concurrent requests can't both claim one
	for (const id of ids) staged.delete(id);
	const stored: StoredImage[] = [];
	try {
		for (const id of ids) {
			stored.push(await storeUpload(kind, await fs.promises.readFile(fileOf(id))));
			await drop(id);
		}
	} catch (e) {
		await removeUploads(stored.map((s) => s.url));
		await Promise.all(ids.map(drop));
		throw e;
	}
	return stored;
}
