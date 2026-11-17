import { json } from '@sveltejs/kit';
import { handle, getService, requireVolunteer } from '$lib/server/api';
import type { RequestHandler } from './$types';

/**
 * The suggestion view (§5.1/D9): my pending/rejected suggestions plus
 * pending ones targeting my scopes (owner counts as receiver of all).
 */
export const GET: RequestHandler = async ({ request, locals }) =>
	handle(async () => {
		const actor = await requireVolunteer(request, locals);
		const service = getService();
		const context = (await service.loadActorContext(actor.id)) ?? undefined;
		if (!context) return json([]);
		return json(await service.listSuggestions(context));
	});
