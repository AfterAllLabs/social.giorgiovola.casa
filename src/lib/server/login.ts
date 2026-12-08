import type { RequestEvent } from '@sveltejs/kit';
import { and, desc, eq, isNull, ne, or, sql } from 'drizzle-orm';
import type { User } from '#lib/types.js';
import { db, users } from './db/index.js';
import { fail, rateLimit } from './api.js';
import { dummyVerify, hashPassword, verifyPassword } from './password.js';
import { inviteRequired, lookupInvite, redeemInvite } from './invites.js';
import { clear, clientIp, hit, isLimited } from './ratelimit.js';
import { TOKEN_DAYS, createSession, createToken, revokeOtherSessions } from './session.js';
import { profileColumns, updateProfile } from './profile.js';
import { bannedMessage, stillBanned } from './moderation.js';
import {
	isUniqueViolation,
	validateEmail,
	validateName,
	validatePassword,
	validateUsername
} from './validation.js';

/** Signing in, registering and the account's own credentials. */

const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILS_PER_ACCOUNT = 10;
const MAX_FAILS_PER_IP = 30;
// wrong current passwords across all of an account's sessions
const MAX_FAILS_ACCOUNT_WIDE = 50;
const GENERIC_ERROR = 'Wrong username or password.';
// above any login or password that exists (passwords had no maximum before LIMITS.passwordMax)
const MAX_CREDENTIAL = 1024;

/** Checks a username (or email) and password. Returns the account id, or throws the error. */
export async function passwordLogin(
	rawLogin: string,
	password: string,
	getClientAddress: () => string
) {
	if (!rawLogin || !password) fail(400, 'Please fill out all fields.');
	// refused before any lookup, hashing or rate limit key is made of them
	if (rawLogin.length > MAX_CREDENTIAL || password.length > MAX_CREDENTIAL)
		fail(401, GENERIC_ERROR);
	const login = rawLogin.trim().toLowerCase();
	const accountKey = `login:account:${login}`;
	const ip = clientIp(getClientAddress);
	const ipKey = ip ? `login:ip:${ip}` : null;
	if (isLimited(accountKey, MAX_FAILS_PER_ACCOUNT) || (ipKey && isLimited(ipKey, MAX_FAILS_PER_IP)))
		fail(429, 'Too many failed attempts, try again in 15 minutes.', { 'Retry-After': '900' });

	const res = login.includes('@')
		? await db
				.select()
				.from(users)
				.where(and(sql`lower(${users.email}) = ${login}`, isNull(users.owner_id)))
				.orderBy(desc(sql`(${users.email} = ${rawLogin.trim()})`))
				.limit(1)
		: // identities have no password and can't be logged into directly
		  await db
				.select()
				.from(users)
				.where(and(eq(users.username, login), isNull(users.owner_id)));

	let ok = false;
	if (res.length > 0) {
		// accounts (owner_id IS NULL) always have a password and salt, see users_identity_check
		const { valid, needsRehash } = await verifyPassword(
			password,
			res[0].salt ?? '',
			res[0].password ?? ''
		);
		ok = valid;
		if (valid && needsRehash) {
			// upgrade legacy PBKDF2 hashes now that we know the plaintext
			const { salt, hash } = await hashPassword(password);
			await db.update(users).set({ password: hash, salt }).where(eq(users.id, res[0].id));
		}
	} else {
		await dummyVerify(password);
	}

	if (!ok) {
		hit(accountKey, WINDOW_MS);
		if (ipKey) hit(ipKey, WINDOW_MS);
		fail(401, GENERIC_ERROR);
	}
	clear(accountKey);

	// only said after the password checked out, so it can't be used to probe for accounts
	if (await stillBanned(res[0])) fail(403, bannedMessage(res[0].ban_reason, res[0].banned_until));
	return res[0].id;
}

// wrong invite codes allowed per IP, and across everyone (covers the no-ADDRESS_HEADER case)
const MAX_SIGNUP_FAILS_PER_IP = 10;
const MAX_SIGNUP_FAILS_GLOBAL = 50;
// sign ups with a valid code but a username or email already in use, per code
const MAX_TAKEN_PER_CODE = 10;
const INVALID_INVITE = 'This invite code is not valid: it may have been used, revoked or expired.';

/** Counts a wrong invite code, or throws a 429 once there were too many. */
function inviteAttempts(getClientAddress: () => string) {
	const ip = clientIp(getClientAddress);
	const ipKey = ip ? `signup:ip:${ip}` : null;
	if (
		isLimited('signup:global', MAX_SIGNUP_FAILS_GLOBAL) ||
		(ipKey && isLimited(ipKey, MAX_SIGNUP_FAILS_PER_IP))
	)
		fail(429, 'Too many attempts, try again later.');
	return () => {
		hit('signup:global', WINDOW_MS);
		if (ipKey) hit(ipKey, WINDOW_MS);
	};
}

/**
 * Who invited, for the sign up page: null when the code can't be used. Wrong codes count
 * against the same limits as signing up with them, so this can't be used to guess codes.
 */
export async function checkInvite(code: string, getClientAddress: () => string) {
	const failed = inviteAttempts(getClientAddress);
	const invite = await lookupInvite(code);
	if (!invite) {
		failed();
		fail(404, INVALID_INVITE);
	}
	return invite;
}

/**
 * Creates an account with an invite code (the very first account needs none). Returns its id,
 * or throws the errors (joined in one message).
 */
export async function registerAccount(
	fields: {
		inviteCode: string;
		email: string;
		name: string;
		username: string;
		password: string;
	},
	getClientAddress: () => string
) {
	const email = fields.email.trim();
	const name = fields.name.trim();
	const username = fields.username.trim().toLowerCase();
	const { inviteCode, password } = fields;
	const needsInvite = await inviteRequired();
	if (needsInvite && !inviteCode) fail(400, 'You need an invite code to sign up.');
	if (!email || !name || !username || !password) fail(400, 'Please fill out all fields.');

	// checked before anything else so the form can't be used to probe for existing accounts
	const failed = inviteAttempts(getClientAddress);
	if (needsInvite && !(await lookupInvite(inviteCode))) {
		failed();
		fail(403, INVALID_INVITE);
	}

	const errors = [
		validateEmail(email),
		validateName(name),
		validateUsername(username),
		validatePassword(password)
	].filter((e): e is string => e !== null);
	if (errors.length === 0) {
		const taken = await db
			.select({ username: users.username, email: users.email })
			.from(users)
			.where(or(eq(users.username, username), sql`lower(${users.email}) = lower(${email})`));
		if (taken.some((u) => u.email?.toLowerCase() === email.toLowerCase()))
			errors.push('Email already in use.');
		if (taken.some((u) => u.username === username)) errors.push('Username already in use.');
		// a working code would otherwise let anyone test emails for an account, without limit:
		// these count like wrong codes, and against the code itself
		if (taken.length > 0) {
			const codeKey = `signup:taken:${inviteCode.trim().toLowerCase().slice(0, 64)}`;
			if (isLimited(codeKey, MAX_TAKEN_PER_CODE)) fail(429, 'Too many attempts, try again later.');
			hit(codeKey, WINDOW_MS);
			failed();
		}
	}
	if (errors.length > 0) fail(400, errors.join(' '));

	const { salt, hash } = await hashPassword(password);
	try {
		return await db.transaction(async (tx) => {
			const [created] = await tx
				.insert(users)
				.values({ email, name, username, password: hash, salt })
				.returning({ id: users.id });
			// redeemed with the account, so a code is never used up by a sign up that failed, nor
			// used twice by two at once (the second one rolls back here)
			if (needsInvite && !(await redeemInvite(tx, inviteCode, created.id)))
				fail(403, INVALID_INVITE);
			return created.id;
		});
	} catch (e) {
		// lost a race with a concurrent registration
		if (isUniqueViolation(e)) fail(400, 'Username or email already in use.');
		throw e;
	}
}

const MAX_SIGN_INS = 30;
const SIGN_IN_WINDOW_MS = 60 * 60_000;

/**
 * Signs an account in after a successful login: the browser gets a session cookie (`cookie`,
 * the web UI), any other client a bearer token (`token`, the default).
 */
export async function startSession(
	event: Pick<RequestEvent, 'cookies' | 'locals' | 'request'>,
	accountId: number,
	mode: unknown,
	clientName: unknown
) {
	if (mode !== undefined && mode !== null && mode !== 'token' && mode !== 'cookie')
		fail(400, 'session must be "token" or "cookie"');
	if (clientName != null && typeof clientName !== 'string')
		fail(400, 'client_name must be a string');
	// every sign-in is a sessions row; only failures are limited before this point
	rateLimit(
		`sessions:${accountId}`,
		MAX_SIGN_INS,
		SIGN_IN_WINDOW_MS,
		'Too many sign-ins for this account'
	);
	const userAgent = event.request.headers.get('user-agent');
	if (mode === 'cookie') {
		await createSession(event.cookies, accountId, event.locals.sessions, userAgent);
		return { session: 'cookie' as const };
	}
	const { token, expires_at } = await createToken(accountId, {
		kind: 'token',
		name: typeof clientName === 'string' ? clientName.trim().slice(0, 64) : null,
		userAgent,
		days: TOKEN_DAYS
	});
	return { session: 'token' as const, token, token_type: 'Bearer', expires_at };
}

/** The account (never an identity) as its owner sees it. */
export async function accountProfile(accountId: number) {
	const [row] = await db
		.select({ ...profileColumns, email: users.email, created_at: users.created_at })
		.from(users)
		.where(eq(users.id, accountId));
	return row;
}

/**
 * Changes the profile in use: name, username, bio, website, and the email for accounts
 * (identities have none). Fields left undefined are kept.
 */
export async function updateMe(
	me: User,
	changes: { name?: string; username?: string; bio?: string; website?: string; email?: string },
	currentPassword = '',
	sessionKey: string | null = null
) {
	const { email, ...profile } = changes;
	let cleanEmail: string | null = null;
	if (email !== undefined) {
		if (me.owner_id !== null || me.email === null) fail(400, 'Identities have no email');
		cleanEmail = email.trim();
		const invalid = validateEmail(cleanEmail);
		if (invalid) fail(400, invalid);
		// sending the email unchanged (as the profile form does) needs no password
		if (cleanEmail === me.email) cleanEmail = null;
	}
	if (cleanEmail !== null) {
		await checkCurrentPassword(me.id, currentPassword, sessionKey);
		const [taken] = await db
			.select({ id: users.id })
			.from(users)
			.where(and(sql`lower(${users.email}) = lower(${cleanEmail})`, ne(users.id, me.id)));
		if (taken) fail(400, 'Email already in use.');
	}
	// the profile first: it is the part that can still fail validation
	if (Object.keys(profile).length > 0) {
		const result = await updateProfile(me.id, me.username, profile);
		if ('error' in result) fail(400, result.error);
	}
	if (cleanEmail !== null) {
		try {
			await db.update(users).set({ email: cleanEmail }).where(eq(users.id, me.id));
		} catch (e) {
			if (isUniqueViolation(e)) fail(400, 'Email already in use.');
			throw e;
		}
	}
	const [row] = await db
		.select({ ...profileColumns, email: users.email, created_at: users.created_at })
		.from(users)
		.where(eq(users.id, me.id));
	return row;
}

/**
 * Re-checks the account's password before a sensitive change (a new password or email, a
 * personal access token), so a stolen session or token alone can't make its access stick.
 * Wrong guesses are limited per session or token, so a stolen one can't lock the owner out, and
 * across the whole account at a looser cap.
 */
export async function checkCurrentPassword(
	accountId: number,
	current: string,
	sessionKey: string | null
) {
	if (!current) fail(400, 'current_password is required for this change');
	if (current.length > MAX_CREDENTIAL) fail(403, 'The current password is wrong.');
	const sessionLimit = `password:${accountId}:${sessionKey ?? ''}`;
	const accountLimit = `password:${accountId}`;
	if (
		isLimited(sessionLimit, MAX_FAILS_PER_ACCOUNT) ||
		isLimited(accountLimit, MAX_FAILS_ACCOUNT_WIDE)
	)
		fail(429, 'Too many attempts, try again later.');
	const [row] = await db
		.select({ password: users.password, salt: users.salt })
		.from(users)
		.where(eq(users.id, accountId));
	const { valid } = await verifyPassword(current, row?.salt ?? '', row?.password ?? '');
	if (!valid) {
		hit(sessionLimit, WINDOW_MS);
		hit(accountLimit, WINDOW_MS);
		fail(403, 'The current password is wrong.');
	}
}

/**
 * Changes the account's password once the current one checks out, then signs out every other
 * session and token (`keepKey` is the one making the request).
 */
export async function changePassword(
	accountId: number,
	current: string,
	next: string,
	keepKey: string | null
) {
	await checkCurrentPassword(accountId, current, keepKey);
	const invalid = validatePassword(next);
	if (invalid) fail(400, invalid);
	const { salt, hash } = await hashPassword(next);
	await db.update(users).set({ password: hash, salt }).where(eq(users.id, accountId));
	await revokeOtherSessions(accountId, keepKey);
}
