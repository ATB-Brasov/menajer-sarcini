import { getService } from '$lib/server/api';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	if (!locals.volunteer)
		return { tasks: [], summary: { finished: 0, total: 0, inProgress: 0 }, candidateTaskIds: [] };
	const service = getService();
	// One call per concern, but the summary is computed from the same DB pass
	// the stats module uses — points come from `locals.volunteer` (single row).
	const context = (await service.loadActorContext(locals.volunteer.id)) ?? undefined;
	const [tasks, summary, candidateTaskIds] = await Promise.all([
		service.listTasks(context),
		service.getDashboardSummary(locals.volunteer.id),
		service.listCandidateTaskIds(locals.volunteer.id)
	]);
	return { tasks, summary, candidateTaskIds };
};
