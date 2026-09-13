import { getService } from '$lib/server/api';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	if (!locals.volunteer) return { projects: [] };
	return { projects: await getService().listProjects(locals.volunteer.id) };
};
