import { json } from '@sveltejs/kit';
import {
	handle,
	getService,
	parseBody,
	requireVolunteer,
	projectPatchSchema
} from '$lib/server/api';
import type { RequestHandler } from './$types';

/** Project details: the project, its tasks with assignment status, and its followers. */
export const GET: RequestHandler = async ({ params, request, locals }) =>
	handle(async () => {
		const viewer = await requireVolunteer(request, locals);
		const service = getService();
		const id = Number(params.id);
		const project = await service.getProject(id);
		if (!project) return json({ error: 'project_not_found' }, { status: 404 });
		const context = (await service.loadActorContext(viewer.id)) ?? undefined;
		const [tasks, followers] = await Promise.all([
			service.listTasks(context),
			service.listProjectFollowers(id)
		]);
		return json({
			project,
			followers,
			tasks: tasks.filter((t) => t.projectId === id)
		});
	});

export const PATCH: RequestHandler = async ({ params, request, locals }) =>
	handle(async () => {
		const actor = await requireVolunteer(request, locals);
		const body = await parseBody(request, projectPatchSchema);
		const project = await getService().updateProject(Number(params.id), body, actor.id);
		return json(project);
	});
