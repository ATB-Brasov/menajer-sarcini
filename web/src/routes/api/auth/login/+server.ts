import { json } from '@sveltejs/kit';
import { dev } from '$app/environment';
import { handle, getService, parseBody, loginSchema } from '$lib/server/api';
import { checkLoginLimit, resetLoginLimit, pruneLoginLimits } from '$lib/server/rate-limit';
import { SESSION_COOKIE, sessionCookieOptions } from '$lib/server/session';
import type { RequestHandler } from './$types';

/**
 * Email/username + password login. Sets a session cookie on success and
 * remembers the password was changed, so the UI can force the change flow.
 */
export const POST: RequestHandler = async ({ request, cookies }) =>
	handle(async () => {
		const body = await parseBody(request, loginSchema);
		if (!checkLoginLimit(body.identifier)) {
			return json(
				{ error: 'too_many_attempts', message: 'Prea multe încercări. Încearcă mai târziu.' },
				{ status: 429 }
			);
		}

		const service = getService();
		const volunteer = await service.verifyLogin(body.identifier, body.password);
		resetLoginLimit(body.identifier);
		pruneLoginLimits();

		const { token } = await service.createSession(volunteer.id);
		cookies.set(SESSION_COOKIE, token, sessionCookieOptions(!dev));
		return json(volunteer);
	});
