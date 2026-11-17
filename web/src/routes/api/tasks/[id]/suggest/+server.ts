import { json } from '@sveltejs/kit';
import { handle, getService, parseBody, requireVolunteer, suggestionSchema } from '$lib/server/api';
import type { RequestHandler } from './$types';

/** Proposes a root transfer (§5.1) — owner/administrators only. */
export const POST: RequestHandler = async ({ params, request, locals }) =>
	handle(async () => {
		const actor = await requireVolunteer(request, locals);
		const body = await parseBody(request, suggestionSchema);
		const suggestion = await getService().suggestTask(
			Number(params.id),
			body.targetKind,
			body.targetId,
			actor.id
		);
		return json(suggestion, { status: 201 });
	});
