import { json } from '@sveltejs/kit';
import { handle, getService, parseBody, requireVolunteer, shareSchema } from '$lib/server/api';
import type { RequestHandler } from './$types';

/** Shares a dept-rooted task read-only with another department (§5.2). */
export const PUT: RequestHandler = async ({ params, request, locals }) =>
	handle(async () => {
		const actor = await requireVolunteer(request, locals);
		const body = await parseBody(request, shareSchema);
		const shares = await getService().shareTask(Number(params.id), body.departmentId, actor.id);
		return json(shares);
	});
