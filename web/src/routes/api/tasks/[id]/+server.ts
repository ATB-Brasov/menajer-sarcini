import { json } from '@sveltejs/kit';
import { handle, getService, parseBody, requireVolunteer, statusSchema } from '$lib/server/api';
import type { RequestHandler } from './$types';

export const PATCH: RequestHandler = async ({ params, request }) =>
	handle(async () => {
		const volunteer = await requireVolunteer(request);
		const body = await parseBody(request, statusSchema);
		const task = await getService().setStatus(Number(params.id), body.status, volunteer.telegramId);
		return json(task);
	});
