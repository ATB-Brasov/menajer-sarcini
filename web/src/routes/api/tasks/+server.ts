import { json } from '@sveltejs/kit';
import { handle, getService, parseBody, requireVolunteer, createSchema } from '$lib/server/api';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ request, locals }) => {
	return handle(async () => {
		const volunteer = await requireVolunteer(request, locals);
		return json(await getService().listTasksForVolunteer(volunteer.id));
	});
};

export const POST: RequestHandler = async ({ request, locals }) =>
	handle(async () => {
		const volunteer = await requireVolunteer(request, locals);
		const body = await parseBody(request, createSchema);
		const task = await getService().createTask(
			body.title,
			body.points ?? 1,
			volunteer.id,
			body.description || null
		);
		return json(task, { status: 201 });
	});
