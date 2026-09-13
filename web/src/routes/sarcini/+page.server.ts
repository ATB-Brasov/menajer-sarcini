import { getService } from '$lib/server/api';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	if (!locals.volunteer) return { tasks: [], volunteer: null };
	return { tasks: await getService().listTasks(), volunteer: locals.volunteer };
};
