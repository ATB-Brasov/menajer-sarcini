import { json } from '@sveltejs/kit';
import { handle, getService, requireVolunteer } from '$lib/server/api';
import { isAdmin } from '$lib/types';
import type { RequestHandler } from './$types';

/** Admin-only view of the trash: tasks awaiting their permanent wipe. */
export const GET: RequestHandler = async ({ request, locals }) =>
	handle(async () => {
		const volunteer = await requireVolunteer(request, locals);
		if (!isAdmin(volunteer.role)) return json({ error: 'forbidden' }, { status: 403 });
		return json(await getService().listTrash());
	});
