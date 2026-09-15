import { error } from '@sveltejs/kit';
import { getService } from '$lib/server/api';
import { isAdmin } from '$lib/types';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	if (!locals.volunteer || !isAdmin(locals.volunteer.role))
		error(403, 'Doar administratorii pot vedea coșul de gunoi');
	return { items: await getService().listTrash() };
};
