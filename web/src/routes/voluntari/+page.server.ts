import { getService } from '$lib/server/api';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async () => {
	return { volunteers: await getService().listVolunteers() };
};
