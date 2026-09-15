import { json } from '@sveltejs/kit';
import { handle, getService, requireVolunteer } from '$lib/server/api';
import type { RequestHandler } from './$types';

/** Permanent deletion of one trashed task, without waiting for the timer. */
export const DELETE: RequestHandler = async ({ params, request, locals }) =>
	handle(async () => {
		const volunteer = await requireVolunteer(request, locals);
		await getService().purgeTrashTask(Number(params.id), volunteer.id);
		return json({ ok: true });
	});
