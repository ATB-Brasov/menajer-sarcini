import { createHmac, createHash } from 'node:crypto';
import { validate, parse, type InitData } from '@telegram-apps/init-data-node';
import { env } from '$env/dynamic/private';
import { dev } from '$app/environment';

export interface TelegramUser {
	id: number;
	firstName?: string;
	lastName?: string;
	username?: string;
}

function toUser(u: InitData['user']): TelegramUser | null {
	if (!u) return null;
	return {
		id: u.id,
		firstName: u.first_name,
		lastName: u.last_name,
		username: u.username
	};
}

/**
 * Authenticates a Mini App request from its `Authorization: tma <initData>`
 * header. initData is signed by Telegram with the bot token, so validating
 * the HMAC proves the user identity without any session store.
 *
 * In dev (plain browser) a `x-dev-user-id` header can be used instead.
 */
export function getAuthorizedUser(request: Request): TelegramUser | null {
	const auth = request.headers.get('authorization');
	if (auth?.startsWith('tma ')) {
		try {
			validate(auth.slice(4), env.BOT_TOKEN ?? '', { expiresIn: 86400 });
			const data: InitData = parse(auth.slice(4));
			return toUser(data.user);
		} catch {
			return null;
		}
	}

	if (dev) {
		const devId = request.headers.get('x-dev-user-id');
		if (devId && /^\d+$/.test(devId)) return { id: Number(devId) };
	}

	return null;
}

export interface WidgetUser {
	id: number;
	first_name?: string;
	last_name?: string;
	username?: string;
	photo_url?: string;
	auth_date: number;
	hash: string;
}

/**
 * Validates a Telegram Login Widget callback. The widget signs `key=value`
 * pairs (sorted by key, joined by newline) with HMAC-SHA256 using
 * `SHA256(bot_token)` as the key. Also rejects callbacks older than a day.
 */
export function validateWidgetLogin(user: WidgetUser, botToken: string): boolean {
	const secret = createHash('sha256').update(botToken).digest();
	const fields: Record<string, string> = {
		id: String(user.id),
		auth_date: String(user.auth_date)
	};
	if (user.first_name) fields.first_name = user.first_name;
	if (user.last_name) fields.last_name = user.last_name;
	if (user.username) fields.username = user.username;
	if (user.photo_url) fields.photo_url = user.photo_url;

	const dataCheckString = Object.keys(fields)
		.sort()
		.map((k) => `${k}=${fields[k]}`)
		.join('\n');

	const expected = createHmac('sha256', secret).update(dataCheckString).digest('hex');
	const supplied = user.hash;

	const a = Buffer.from(expected, 'hex');
	const b = Buffer.from(supplied, 'hex');
	if (a.length !== b.length || a.length === 0) return false;
	if (!a.equals(b)) return false;

	return Math.abs(Date.now() / 1000 - user.auth_date) < 86400;
}
