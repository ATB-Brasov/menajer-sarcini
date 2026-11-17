import { json } from '@sveltejs/kit';
import { handle, getService, parseBody, requireVolunteer, memberRefSchema } from '$lib/server/api';
import type { RequestHandler } from './$types';

/** Appoints a project lead (§7: administrators' work). */
export const PUT: RequestHandler = async ({ params, request, locals }) =>
	handle(async () => {
		const actor = await requireVolunteer(request, locals);
		const body = await parseBody(request, memberRefSchema);
		const leads = await getService().addProjectLead(Number(params.id), body.volunteerId, actor.id);
		return json(leads);
	});
