import { error } from '@sveltejs/kit';
import { getService } from '$lib/server/api';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params }) => {
	const task = await getService().getTask(Number(params.id));
	if (!task) error(404, 'Sarcina nu există');
	return { task };
};
