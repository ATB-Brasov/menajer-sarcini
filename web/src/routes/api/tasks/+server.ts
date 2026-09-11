import { json } from '@sveltejs/kit';
import { handle, getService, parseBody, requireUser, createSchema } from '$lib/server/api';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async () => {
	return handle(async () => json(await getService().listTasks()));
};

export const POST: RequestHandler = async ({ request }) =>
	handle(async () => {
		await requireUser(request);
		const body = await parseBody(request, createSchema);
		const task = await getService().createTask(body.title, body.points ?? 1);
		return json(task, { status: 201 });
	});
