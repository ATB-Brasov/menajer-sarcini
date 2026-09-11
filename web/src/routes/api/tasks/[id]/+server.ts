import { json, error } from '@sveltejs/kit';
import { handle, getService } from '$lib/server/api';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ params }) =>
	handle(async () => {
		const task = await getService().getTask(Number(params.id));
		if (!task) error(404, 'Sarcina nu există');
		return json(task);
	});
