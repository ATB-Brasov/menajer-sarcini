import { json, error } from '@sveltejs/kit';
import { handle, getService, parseBody, requireVolunteer, depSchema } from '$lib/server/api';
import type { RequestHandler } from './$types';

/** Adds a blocked-by edge (cycle-safe). */
export const POST: RequestHandler = async ({ params, request, locals }) =>
	handle(async () => {
		await requireVolunteer(request, locals);
		const body = await parseBody(request, depSchema);
		await getService().addDependency(Number(params.id), body.blockedById);
		return json({ ok: true }, { status: 201 });
	});

/** Removes a blocked-by edge. */
export const DELETE: RequestHandler = async ({ params, request, url, locals }) =>
	handle(async () => {
		await requireVolunteer(request, locals);
		const blockedById = Number(url.searchParams.get('blockedById'));
		if (!Number.isInteger(blockedById) || blockedById <= 0) error(400, 'blockedById invalid');
		await getService().removeDependency(Number(params.id), blockedById);
		return json({ ok: true });
	});
