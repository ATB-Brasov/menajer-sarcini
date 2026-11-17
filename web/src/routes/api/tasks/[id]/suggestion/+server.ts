import { json } from '@sveltejs/kit';
import { handle, getService, parseBody, requireVolunteer, decisionSchema } from '$lib/server/api';
import type { RequestHandler } from './$types';

/** Accept (root transfer + publish) or reject (task → stale) (§5.1 steps 2-4). */
export const POST: RequestHandler = async ({ params, request, locals }) =>
	handle(async () => {
		const actor = await requireVolunteer(request, locals);
		const body = await parseBody(request, decisionSchema);
		const task = await getService().decideSuggestion(Number(params.id), body.accept, actor.id);
		return json(task);
	});
