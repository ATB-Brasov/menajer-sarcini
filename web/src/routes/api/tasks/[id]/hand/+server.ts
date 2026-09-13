import { json } from '@sveltejs/kit';
import { handle, getService, requireVolunteer } from '$lib/server/api';
import type { RequestHandler } from './$types';

/** Raises a hand on a curated task (admin picks from the pool). */
export const POST: RequestHandler = async ({ params, request, locals }) =>
	handle(async () => {
		const volunteer = await requireVolunteer(request, locals);
		await getService().raiseHand(Number(params.id), volunteer.id);
		return json({ ok: true });
	});
