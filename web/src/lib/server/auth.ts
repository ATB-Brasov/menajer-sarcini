import { validate, parse, type InitData } from '@telegram-apps/init-data-node';
import { env } from '$env/dynamic/private';
import { dev } from '$app/environment';

/**
 * Authenticates a Mini App request from its `Authorization: tma <initData>`
 * header. initData is signed by Telegram with the bot token, so validating
 * the HMAC proves the user identity without any session store.
 *
 * In dev (plain browser) a `x-dev-user-id` header can be used instead.
 */
export function getAuthorizedUserId(request: Request): number | null {
	const auth = request.headers.get('authorization');
	if (auth?.startsWith('tma ')) {
		try {
			validate(auth.slice(4), env.BOT_TOKEN ?? '', { expiresIn: 86400 });
			const data: InitData = parse(auth.slice(4));
			return data.user?.id ?? null;
		} catch {
			return null;
		}
	}

	if (dev) {
		const devId = request.headers.get('x-dev-user-id');
		if (devId && /^\d+$/.test(devId)) return Number(devId);
	}

	return null;
}
