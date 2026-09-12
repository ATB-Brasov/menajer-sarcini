import { error } from '@sveltejs/kit';
import { getService } from '$lib/server/api';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params }) => {
	const service = getService();
	const [task, volunteers] = await Promise.all([
		service.getTask(Number(params.id)),
		service.listVolunteers()
	]);
	if (!task) error(404, 'Sarcina nu există');
	return { task, volunteers };
};
