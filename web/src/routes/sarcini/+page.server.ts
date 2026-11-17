import { getService } from '$lib/server/api';
import type { TaskListItem, Volunteer } from '$lib/types';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	if (!locals.volunteer)
		return {
			tasks: [] as TaskListItem[],
			volunteer: null,
			candidateTaskIds: [] as number[],
			suggestions: []
		};
	const service = getService();
	const context = (await service.loadActorContext(locals.volunteer.id)) ?? undefined;
	const [tasks, candidateTaskIds, suggestions] = await Promise.all([
		service.listTasks(context),
		service.listCandidateTaskIds(locals.volunteer.id),
		context ? service.listSuggestions(context) : Promise.resolve([])
	]);
	return { tasks, volunteer: locals.volunteer as Volunteer, candidateTaskIds, suggestions };
};
