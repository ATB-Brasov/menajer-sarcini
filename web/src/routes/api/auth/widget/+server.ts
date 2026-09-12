import { json } from '@sveltejs/kit';
import { dev } from '$app/environment';
import { env } from '$env/dynamic/private';
import { validateWidgetLogin } from '$lib/server/auth';
import { handle, getService, parseBody, widgetSchema } from '$lib/server/api';
import { SESSION_COOKIE, sessionCookieOptions } from '$lib/server/session';
import type { RequestHandler } from './$types';

/**
 * Login with the Telegram Login Widget (used outside the Mini App, e.g. in a
 * browser). The widget's signed payload identifies the Telegram user; we log
 * them into their existing account. The roster closed-app model means no
 * account, no access — get one created by an admin.
 */
export const POST: RequestHandler = async ({ request, cookies }) =>
	handle(async () => {
		const body = await parseBody(request, widgetSchema);

		const botToken = env.BOT_TOKEN ?? '';
		if (!botToken || !validateWidgetLogin(body.user, botToken)) {
			return json(
				{ error: 'invalid_widget', message: 'Autentificarea Telegram a eșuat' },
				{ status: 401 }
			);
		}

		const service = getService();
		const volunteer = await service.getVolunteerByTelegramId(body.user.id);
		if (!volunteer) {
			return json(
				{
					error: 'forbidden',
					message: 'Acest cont Telegram nu are un cont. Contactează un administrator.'
				},
				{ status: 403 }
			);
		}
		if (!volunteer.active) {
			return json(
				{ error: 'account_disabled', message: 'Contul tău a fost dezactivat' },
				{ status: 403 }
			);
		}

		const { token } = await service.createSession(volunteer.id);
		cookies.set(SESSION_COOKIE, token, sessionCookieOptions(!dev));
		return json(volunteer);
	});
