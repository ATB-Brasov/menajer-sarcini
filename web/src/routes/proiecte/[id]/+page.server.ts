import { error } from '@sveltejs/kit';
import { getService } from '$lib/server/api';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params, locals }) => {
	if (!locals.volunteer) return { project: null, tasks: [] };
	const service = getService();
	const project = await service.getProject(Number(params.id));
	if (!project) error(404, 'Proiectul nu există');
	const tasks = (await service.listTasks()).filter((t) => t.projectId === project.id);
	return { project, tasks };
};
