import { json } from '@sveltejs/kit';
import {
	handle,
	getService,
	parseBody,
	requireVolunteer,
	changePasswordSchema
} from '$lib/server/api';
import type { RequestHandler } from './$types';

/**
 * Changes the acting volunteer's password (current password required when a
 * history hash exists — i.e. after the temp-password first login).
 */
export const POST: RequestHandler = async ({ request, locals }) =>
	handle(async () => {
		const volunteer = await requireVolunteer(request, locals);
		const body = await parseBody(request, changePasswordSchema);
		await getService().setPassword(volunteer.id, body.newPassword, body.currentPassword);
		return json({ ok: true });
	});
