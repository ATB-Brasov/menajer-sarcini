import { json } from '@sveltejs/kit';
import { z } from 'zod';
import { handle, getService, parseBody, requireVolunteer } from '$lib/server/api';
import type { RequestHandler } from './$types';

const preassignSchema = z.object({
	taskId: z.number().int().positive(),
	volunteerId: z.number().int().positive()
});

/** Board action: assigns a project follower straight onto one of its tasks. */
export const POST: RequestHandler = async ({ request, locals }) =>
	handle(async () => {
		const volunteer = await requireVolunteer(request, locals);
		const body = await parseBody(request, preassignSchema);
		const task = await getService().preassignFollower(body.taskId, body.volunteerId, volunteer.id);
		return json(task);
	});
