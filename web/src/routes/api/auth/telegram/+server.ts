import { json, error } from '@sveltejs/kit';
import { dev } from '$app/environment';
import { getAuthorizedUser } from '$lib/server/auth';
import { getService } from '$lib/server/api';
import { SESSION_COOKIE, sessionCookieOptions } from '$lib/server/session';
import type { RequestHandler } from './$types';

/**
 * Establishes a browser session from a Telegram Mini App `initData` payload
 * (`Authorization: tma <initData>`). Used by the Mini App on first load, since
 * initData only exists client-side; afterwards the cookie authenticates SSR.
 */
export const POST: RequestHandler = async ({ request, cookies }) => {
	const user = getAuthorizedUser(request);
	if (!user) error(401, 'Neautorizat');

	const service = getService();
	const volunteer = await service.upsertVolunteer({
		telegramId: user.id,
		firstName: user.firstName ?? null,
		lastName: user.lastName ?? null,
		username: user.username ?? null
	});
	const { token } = await service.createSession(volunteer.telegramId);
	cookies.set(SESSION_COOKIE, token, sessionCookieOptions(!dev));
	return json(volunteer);
};
