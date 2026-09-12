import { json } from '@sveltejs/kit';
import { handle, getService, parseBody, requireVolunteer, groupSchema } from '$lib/server/api';
import { isAdmin } from '$lib/types';
import type { RequestHandler } from './$types';

/**
 * Registered groups, each with roster size. Group creation via the web UI is
 * admin-only; the bot's /setgrup is the usual path.
 */
export const GET: RequestHandler = async ({ request, locals }) =>
	handle(async () => {
		await requireVolunteer(request, locals);
		const service = getService();
		const groups = await service.listGroups();
		const withSizes = await Promise.all(
			groups.map(async (g) => ({
				...g,
				memberCount: (await service.listChatMembers(g.chatId)).length
			}))
		);
		return json(withSizes);
	});

export const POST: RequestHandler = async ({ request, locals }) =>
	handle(async () => {
		const actor = await requireVolunteer(request, locals);
		if (!isAdmin(actor.role))
			return json(
				{ error: 'forbidden', message: 'Doar administratorii pot adăuga grupuri' },
				{ status: 403 }
			);

		const body = await parseBody(request, groupSchema);
		const group = await getService().registerGroup({ chatId: body.chatId, title: body.title });
		return json(group, { status: 201 });
	});
