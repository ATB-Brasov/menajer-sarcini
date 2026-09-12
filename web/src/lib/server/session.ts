import { createHash, randomBytes } from 'node:crypto';

export const SESSION_COOKIE = 'atbot_session';
export const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30; // 30 days

/** Opaque session token handed to the client (never stored as-is). */
export function generateSessionToken(): string {
	return randomBytes(32).toString('base64url');
}

/** Only the hash is persisted, so a DB leak can't be replayed as a session. */
export function hashSessionToken(token: string): string {
	return createHash('sha256').update(token).digest('hex');
}

/**
 * Cookie attributes. `SameSite=None; Secure` is required for the Mini App
 * iframe on web.telegram.org; over plain-HTTP dev we fall back to Lax.
 */
export function sessionCookieOptions(secure: boolean) {
	return {
		path: '/',
		httpOnly: true,
		sameSite: secure ? ('none' as const) : ('lax' as const),
		secure,
		maxAge: Math.floor(SESSION_TTL_MS / 1000)
	};
}
