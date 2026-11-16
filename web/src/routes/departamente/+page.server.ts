import { getService } from '$lib/server/api';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	if (!locals.volunteer) return { departments: [], volunteers: [] };
	const service = getService();
	const [departments, volunteers] = await Promise.all([
		service.listDepartments(),
		service.listVolunteers()
	]);
	return { departments, volunteers };
};
