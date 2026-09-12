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
