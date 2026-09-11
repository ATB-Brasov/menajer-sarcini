import { json } from '@sveltejs/kit';
import { handle, getService, requireUser } from '$lib/server/api';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ params, request }) =>
	handle(async () => {
		const userId = await requireUser(request);
		const task = await getService().finishTask(Number(params.id), userId);
		return json(task);
	});
