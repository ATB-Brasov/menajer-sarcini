import { json, error } from '@sveltejs/kit';
import { z } from 'zod';
import { handle, getService, parseBody, requireVolunteer, roleSchema } from '$lib/server/api';
import type { RequestHandler } from './$types';

const patchSchema = z.object({
	role: roleSchema.shape.role.optional(),
	active: z.boolean().optional()
});

/**
 * Admin-only volunteer management: promote/demote roles and enable/disable
 * accounts. Both are guarded in the service (last owner, owners untouchable).
 */
export const PATCH: RequestHandler = async ({ params, request, locals }) =>
	handle(async () => {
		const actor = await requireVolunteer(request, locals);
		const body = await parseBody(request, patchSchema);
		if (body.role === undefined && body.active === undefined) error(400, 'Nimic de actualizat');

		const service = getService();
		const id = Number(params.id);
		if (body.active !== undefined && body.role === undefined) {
			return json(await service.setActive(id, body.active, actor.id));
		}
		if (body.role !== undefined && body.active === undefined) {
			return json(await service.setRole(id, body.role, actor.id));
		}
		error(400, 'Actualizează un singur câmp odată');
	});
