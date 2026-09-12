import { json, error } from '@sveltejs/kit';
import { handle, getService, parseBody, requireVolunteer, groupPatchSchema } from '$lib/server/api';
import { isAdmin } from '$lib/types';
import type { RequestHandler } from './$types';

export const PATCH: RequestHandler = async ({ params, request, locals }) =>
	handle(async () => {
		const actor = await requireVolunteer(request, locals);
		if (!isAdmin(actor.role))
			return json(
				{ error: 'forbidden', message: 'Doar administratorii pot modifica grupuri' },
				{ status: 403 }
			);

		const body = await parseBody(request, groupPatchSchema);
		const group = await getService().updateGroup(Number(params.id), body);
		return json(group);
	});

/** Roster of a group: cached Telegram members tracked from interactions. */
export const GET: RequestHandler = async ({ params, request, locals }) =>
	handle(async () => {
		await requireVolunteer(request, locals);
		const service = getService();
		const group = await service.getGroup(Number(params.id));
		if (!group) error(404, 'Grupul nu există');
		return json(await service.listChatMembers(group.chatId));
	});
