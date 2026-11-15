import { json } from '@sveltejs/kit';
import { handle, getService, parseBody, forgotPasswordSchema } from '$lib/server/api';
import { checkResetRequestLimit, pruneLoginLimits } from '$lib/server/rate-limit';
import { notifyUser, hasUserMessenger } from '$lib/server/user-messenger';
import type { RequestHandler } from './$types';

/**
 * First step of Telegram recovery: creates (or replaces) a 6-digit code and
 * DMs it to the linked account. The response is generic on purpose — it never
 * reveals whether the identifier exists or has Telegram linked. When no
 * instant bot path is wired yet, the code falls back to the notification
 * outbox so the jobs loop still delivers it.
 */
export const POST: RequestHandler = async ({ request }) =>
	handle(async () => {
		const body = await parseBody(request, forgotPasswordSchema);
		if (!checkResetRequestLimit(body.identifier)) {
			return json(
				{ error: 'too_many_attempts', message: 'Prea multe cereri. Încearcă mai târziu.' },
				{ status: 429 }
			);
		}

		const service = getService();
		const reset = await service.requestPasswordReset(body.identifier);
		if (reset) {
			const text =
				`🔐 Cod de recuperare: ${reset.code}\n` +
				'Valabil 15 minute. Dacă nu ai cerut tu, ignoră mesajul.';
			notifyUser(reset.telegramId, text);
			if (!hasUserMessenger()) {
				await service.enqueueNotification(reset.volunteerId, text);
			}
		}
		pruneLoginLimits();
		return json({ ok: true });
	});
