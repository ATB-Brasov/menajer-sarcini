import { json } from '@sveltejs/kit';
import {
	handle,
	getService,
	parseBody,
	requireVolunteer,
	projectPatchSchema
} from '$lib/server/api';
import type { RequestHandler } from './$types';

/** Project details: the project plus its tasks with assignment status. */
export const GET: RequestHandler = async ({ params, request, locals }) =>
	handle(async () => {
		await requireVolunteer(request, locals);
		const service = getService();
		const id = Number(params.id);
		const project = await service.getProject(id);
		if (!project) return json({ error: 'project_not_found' }, { status: 404 });
		const tasks = (await service.listTasks()).filter((t) => t.projectId === id);
		return json({ project, tasks });
	});

export const PATCH: RequestHandler = async ({ params, request, locals }) =>
	handle(async () => {
		await requireVolunteer(request, locals);
		const body = await parseBody(request, projectPatchSchema);
		const project = await getService().updateProject(Number(params.id), body);
		return json(project);
	});
