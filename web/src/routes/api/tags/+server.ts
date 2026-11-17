import { json } from '@sveltejs/kit';
import { handle, getService, parseBody, requireVolunteer, tagCreateSchema } from '$lib/server/api';
import type { RequestHandler } from './$types';

/** The tag registry (§8) — names for follow inputs and id↔name display. */
export const GET: RequestHandler = async ({ request, locals }) =>
	handle(async () => {
		await requireVolunteer(request, locals);
		return json(await getService().listTags());
	});

/** Creates a registry tag — engine-gated per scope (D17). */
export const POST: RequestHandler = async ({ request, locals }) =>
	handle(async () => {
		const actor = await requireVolunteer(request, locals);
		const body = await parseBody(request, tagCreateSchema);
		return json(await getService().createTag(body, actor.id), { status: 201 });
	});
