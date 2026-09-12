import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt) as (
	password: string,
	salt: Buffer,
	keylen: number
) => Promise<Buffer>;

const KEY_LENGTH = 32;

/**
 * Memory-hard password hashing with node:crypto (no native dependencies,
 * safe in Docker/nix). Format: `scrypt$<salt b64>$<key b64>`.
 */
export async function hashPassword(password: string): Promise<string> {
	const salt = randomBytes(16);
	const derived = await scryptAsync(password, salt, KEY_LENGTH);
	return `scrypt$${salt.toString('base64')}$${derived.toString('base64')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
	try {
		const [algo, saltB64, keyB64] = stored.split('$');
		if (algo !== 'scrypt') return false;
		const salt = Buffer.from(saltB64, 'base64');
		const expected = Buffer.from(keyB64, 'base64');
		const derived = await scryptAsync(password, salt, expected.length);
		return timingSafeEqual(derived, expected);
	} catch {
		return false;
	}
}

/**
 * Deliberately expensive no-op used to even out response times for unknown
 * logins (constant-time-ish behavior without timing oracles).
 */
export async function burnVerificationTime(): Promise<void> {
	await scryptAsync('timing-equalizer', randomBytes(16), KEY_LENGTH);
}
