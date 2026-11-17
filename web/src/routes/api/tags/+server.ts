import { json } from '@sveltejs/kit';
import { handle, getService, requireVolunteer } from '$lib/server/api';
import type { RequestHandler } from './$types';

/** The tag registry (§8) — names for follow inputs and id↔name display. */
export const GET: RequestHandler = async ({ request, locals }) =>
	handle(async () => {
		await requireVolunteer(request, locals);
		return json(await getService().listTags());
	});
