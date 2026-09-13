import { json } from '@sveltejs/kit';
import { handle, getService, requireVolunteer } from '$lib/server/api';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ params, request, locals }) =>
	handle(async () => {
		const volunteer = await requireVolunteer(request, locals);
		await getService().followProject(Number(params.id), volunteer.id);
		return json({ ok: true });
	});

export const DELETE: RequestHandler = async ({ params, request, locals }) =>
	handle(async () => {
		const volunteer = await requireVolunteer(request, locals);
		await getService().unfollowProject(Number(params.id), volunteer.id);
		return json({ ok: true });
	});
