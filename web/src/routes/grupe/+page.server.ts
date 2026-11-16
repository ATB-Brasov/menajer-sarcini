import { getService } from '$lib/server/api';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	if (!locals.volunteer) return { groups: [] };
	const service = getService();
	const groups = await service.listGroups();
	const withSizes = await Promise.all(
		groups.map(async (g) => ({
			...g,
			memberCount: (await service.listChatMembers(g.chatId)).length,
			defaultProjectTitle:
				g.defaultProjectId !== null
					? ((await service.getProject(g.defaultProjectId))?.title ?? null)
					: null
		}))
	);
	return { groups: withSizes };
};
