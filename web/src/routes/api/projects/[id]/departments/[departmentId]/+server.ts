import { json } from '@sveltejs/kit';
import { handle, getService, requireVolunteer } from '$lib/server/api';
import type { RequestHandler } from './$types';

/** Unlinks a department — refused when a dept-scoped project would lose its last one. */
export const DELETE: RequestHandler = async ({ params, request, locals }) =>
	handle(async () => {
		const actor = await requireVolunteer(request, locals);
		const ids = await getService().unlinkProjectDepartment(
			Number(params.id),
			Number(params.departmentId),
			actor.id
		);
		return json({ departmentIds: ids });
	});
