import { json } from '@sveltejs/kit';
import { handle, getService, requireVolunteer } from '$lib/server/api';
import type { RequestHandler } from './$types';

/** The owning department revokes a share (§5.2). */
export const DELETE: RequestHandler = async ({ params, request, locals }) =>
	handle(async () => {
		const actor = await requireVolunteer(request, locals);
		const shares = await getService().revokeShare(
			Number(params.id),
			Number(params.departmentId),
			actor.id
		);
		return json(shares);
	});
