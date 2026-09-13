import { json } from '@sveltejs/kit';
import { handle, getService, requireVolunteer } from '$lib/server/api';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ request, locals }) =>
	handle(async () => {
		const volunteer = await requireVolunteer(request, locals);
		return json(await getService().getPointsHistory(volunteer.id));
	});
