import { error } from '@sveltejs/kit';
import { getService } from '$lib/server/api';
import type { LayoutServerLoad } from './$types';

// Shared by the task view and edit pages (children inherit this data).
export const load: LayoutServerLoad = async ({ params, locals }) => {
	if (!locals.volunteer) return { task: null, volunteers: [] };

	const service = getService();
	const context = (await service.loadActorContext(locals.volunteer.id)) ?? undefined;
	const [task, volunteers] = await Promise.all([
		service.getTask(Number(params.id), context),
		service.listVolunteers()
	]);
	if (!task) error(404, 'Sarcina nu există');
	return { task, volunteers };
};
