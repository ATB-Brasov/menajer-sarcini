import { json } from '@sveltejs/kit';
import { handle, getService, parseBody, requireVolunteer, promoteSchema } from '$lib/server/api';
import type { RequestHandler } from './$types';

/** Admin promotes a candidate from the hand-raise pool into the assignees. */
export const POST: RequestHandler = async ({ params, request, locals }) =>
	handle(async () => {
		const volunteer = await requireVolunteer(request, locals);
		const body = await parseBody(request, promoteSchema);
		const task = await getService().promoteCandidate(
			Number(params.id),
			body.volunteerId,
			volunteer.id
		);
		return json(task);
	});

/** Admin lists the hand-raise pool. */
export const GET: RequestHandler = async ({ params, request, locals }) =>
	handle(async () => {
		await requireVolunteer(request, locals);
		return json(await getService().listCandidates(Number(params.id)));
	});
