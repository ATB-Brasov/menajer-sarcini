import { json } from '@sveltejs/kit';
import { handle, getService, requireVolunteer } from '$lib/server/api';
import type { RequestHandler } from './$types';

/** Removes a lead — or the lead themselves leaving (§7). */
export const DELETE: RequestHandler = async ({ params, request, locals }) =>
	handle(async () => {
		const actor = await requireVolunteer(request, locals);
		const leads = await getService().removeProjectLead(
			Number(params.id),
			Number(params.volunteerId),
			actor.id
		);
		return json(leads);
	});
