import { json } from '@sveltejs/kit';
import { handle, getService, parseBody, resetPasswordSchema } from '$lib/server/api';
import { checkLoginLimit } from '$lib/server/rate-limit';
import type { RequestHandler } from './$types';

/**
 * Second step of Telegram recovery: verifies the 6-digit code and sets the
 * new password (all of the volunteer's sessions are revoked). The guess
 * budget lives on the code itself; this limiter just slows down hammering.
 */
export const POST: RequestHandler = async ({ request }) =>
	handle(async () => {
		const body = await parseBody(request, resetPasswordSchema);
		if (!checkLoginLimit(`reset:${body.identifier}`)) {
			return json(
				{ error: 'too_many_attempts', message: 'Prea multe încercări. Încearcă mai târziu.' },
				{ status: 429 }
			);
		}

		const service = getService();
		await service.resetPassword(body.identifier, body.code, body.newPassword);
		return json({ ok: true });
	});
