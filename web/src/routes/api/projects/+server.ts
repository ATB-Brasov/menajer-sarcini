import { json } from '@sveltejs/kit';
import { handle, getService, parseBody, requireVolunteer, projectSchema } from '$lib/server/api';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ request, locals }) =>
	handle(async () => {
		const volunteer = await requireVolunteer(request, locals);
		return json(await getService().listProjects(volunteer.id));
	});

export const POST: RequestHandler = async ({ request, locals }) =>
	handle(async () => {
		const volunteer = await requireVolunteer(request, locals);
		const body = await parseBody(request, projectSchema);
		const project = await getService().createProject(body, volunteer.id);
		return json(project, { status: 201 });
	});
