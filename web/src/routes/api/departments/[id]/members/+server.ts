import { json } from '@sveltejs/kit';
import { handle, getService, parseBody, requireVolunteer, memberRefSchema } from '$lib/server/api';
import type { RequestHandler } from './$types';

/** Adds a member: owner, or the dept's own admins for plain members (D3). */
export const PUT: RequestHandler = async ({ params, request, locals }) =>
	handle(async () => {
		const actor = await requireVolunteer(request, locals);
		const body = await parseBody(request, memberRefSchema);
		const department = await getService().addDepartmentMember(
			Number(params.id),
			body.volunteerId,
			actor.id
		);
		return json(department);
	});
