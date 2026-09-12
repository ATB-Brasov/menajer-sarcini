import { json } from '@sveltejs/kit';
import { handle, getService, requireVolunteer } from '$lib/server/api';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ params, request }) =>
	handle(async () => {
		const volunteer = await requireVolunteer(request);
		const task = await getService().acceptTask(Number(params.id), volunteer.telegramId);
		return json(task);
	});
