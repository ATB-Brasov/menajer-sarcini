import { json } from '@sveltejs/kit';
import { handle, getService, requireVolunteer } from '$lib/server/api';
import type { RequestHandler } from './$types';

/** A volunteer withdraws from a task they hold; it becomes claimable again. */
export const POST: RequestHandler = async ({ params, request, locals }) =>
	handle(async () => {
		const volunteer = await requireVolunteer(request, locals);
		const task = await getService().refuseTask(Number(params.id), volunteer.id);
		return json(task);
	});
