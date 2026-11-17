import { json, error } from '@sveltejs/kit';
import { handle, getService, parseBody, requireVolunteer, depSchema } from '$lib/server/api';
import type { RequestHandler } from './$types';

/** Adds a blocked-by edge (cycle-safe, gated: edit-or-assignee + visible blocker). */
export const POST: RequestHandler = async ({ params, request, locals }) =>
	handle(async () => {
		const actor = await requireVolunteer(request, locals);
		const body = await parseBody(request, depSchema);
		await getService().addDependency(Number(params.id), body.blockedById, actor.id);
		return json({ ok: true }, { status: 201 });
	});

/** Removes a blocked-by edge (same gate as adding). */
export const DELETE: RequestHandler = async ({ params, request, url, locals }) =>
	handle(async () => {
		const actor = await requireVolunteer(request, locals);
		const blockedById = Number(url.searchParams.get('blockedById'));
		if (!Number.isInteger(blockedById) || blockedById <= 0) error(400, 'blockedById invalid');
		await getService().removeDependency(Number(params.id), blockedById, actor.id);
		return json({ ok: true });
	});
