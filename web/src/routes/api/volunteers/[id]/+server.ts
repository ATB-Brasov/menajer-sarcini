import { json } from '@sveltejs/kit';
import { handle, getService, parseBody, requireVolunteer, roleSchema } from '$lib/server/api';
import type { RequestHandler } from './$types';

export const PATCH: RequestHandler = async ({ params, request, locals }) =>
	handle(async () => {
		const actor = await requireVolunteer(request, locals);
		const body = await parseBody(request, roleSchema);
		const volunteer = await getService().setRole(Number(params.id), body.role, actor.telegramId);
		return json(volunteer);
	});
