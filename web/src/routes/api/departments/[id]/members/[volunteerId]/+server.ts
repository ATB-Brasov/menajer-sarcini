import { json } from '@sveltejs/kit';
import { handle, getService, requireVolunteer } from '$lib/server/api';
import type { RequestHandler } from './$types';

/** Removes a member — same writer rules as adding (D3/§4.2). */
export const DELETE: RequestHandler = async ({ params, request, locals }) =>
	handle(async () => {
		const actor = await requireVolunteer(request, locals);
		const department = await getService().removeDepartmentMember(
			Number(params.id),
			Number(params.volunteerId),
			actor.id
		);
		return json(department);
	});
