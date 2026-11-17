import { getService } from '$lib/server/api';
import type { PageServerLoad } from './$types';

/** Tag registry with stats + the creation scopes + my follows (§8/D17). */
export const load: PageServerLoad = async ({ locals }) => {
	if (!locals.volunteer) return { tags: [], scopes: [], myOverrides: [] };
	const service = getService();
	const [tags, scopes, myOverrides] = await Promise.all([
		service.listTagsWithStats(),
		service.creatableTagScopes(locals.volunteer.id),
		service.listMyOverrides(locals.volunteer.id)
	]);
	return { tags, scopes, myOverrides };
};
