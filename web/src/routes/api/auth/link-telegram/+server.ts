import { json } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import { validateWidgetLogin } from '$lib/server/auth';
import { handle, getService, parseBody, requireVolunteer, widgetSchema } from '$lib/server/api';
import type { RequestHandler } from './$types';

/**
 * Binds a Telegram identity to the session's account. The identity comes from
 * a Telegram Login Widget callback, which Telegram signs with the bot token —
 * proof that the widget owner is this Telegram user.
 */
export const POST: RequestHandler = async ({ request, locals }) =>
	handle(async () => {
		const volunteer = await requireVolunteer(request, locals);
		const body = await parseBody(request, widgetSchema);

		const botToken = env.BOT_TOKEN ?? '';
		if (!botToken || !validateWidgetLogin(body.user, botToken)) {
			return json(
				{ error: 'invalid_widget', message: 'Autentificarea Telegram a eșuat' },
				{ status: 401 }
			);
		}

		const updated = await getService().linkTelegram(volunteer.id, body.user.id);
		return json(updated);
	});
