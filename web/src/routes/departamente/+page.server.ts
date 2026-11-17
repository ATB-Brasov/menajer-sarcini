import { getService } from '$lib/server/api';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	if (!locals.volunteer) return { departments: [] };
	return { departments: await getService().listDepartments() };
};
