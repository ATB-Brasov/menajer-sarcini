import { error } from '@sveltejs/kit';
import { getService } from '$lib/server/api';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params, locals }) => {
	if (!locals.volunteer) return { project: null, tasks: [], followers: [] };
	const service = getService();
	const id = Number(params.id);
	const project = await service.getProject(id);
	if (!project) error(404, 'Proiectul nu există');
	const [tasks, followers] = await Promise.all([
		service.listTasks(),
		service.listProjectFollowers(id)
	]);
	return {
		project,
		followers,
		tasks: tasks.filter((t) => t.projectId === id)
	};
};
