import { getService } from '$lib/server/api';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	if (!locals.volunteer) return { volunteers: [] };
	return { volunteers: await getService().listVolunteers() };
};
