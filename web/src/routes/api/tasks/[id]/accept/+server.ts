import { json } from '@sveltejs/kit';
import { handle, getService, requireVolunteer } from '$lib/server/api';
import type { RequestHandler } from './$types';

/** Claims a task (direct assignment when capacity/curation allows). */
export const POST: RequestHandler = async ({ params, request, locals }) =>
	handle(async () => {
		const volunteer = await requireVolunteer(request, locals);
		const task = await getService().claimTask(Number(params.id), volunteer.id);
		return json(task);
	});
