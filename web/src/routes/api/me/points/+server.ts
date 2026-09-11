import { json } from '@sveltejs/kit';
import { handle, getService, requireUser } from '$lib/server/api';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ request }) =>
	handle(async () => {
		const userId = await requireUser(request);
		return json({ points: await getService().getPoints(userId) });
	});
