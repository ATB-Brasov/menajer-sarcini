import { json, error } from '@sveltejs/kit';
import { handle, getService, parseBody, requireVolunteer, statusSchema } from '$lib/server/api';
import { isAdmin } from '$lib/types';
import type { RequestHandler } from './$types';

export const PATCH: RequestHandler = async ({ params, request, locals }) =>
	handle(async () => {
		const volunteer = await requireVolunteer(request, locals);
		const body = await parseBody(request, statusSchema);

		// Field edits are admin-only; status changes keep their own rules
		// (cancel: admin/owner or assignee — enforced in the service).
		const fieldEdits = {
			title: body.title,
			description: body.description,
			points: body.points,
			deadline: body.deadline
		};
		const hasFieldEdits = Object.values(fieldEdits).some((v) => v !== undefined);
		if (hasFieldEdits) {
			if (!isAdmin(volunteer.role)) {
				return json(
					{ error: 'forbidden', message: 'Doar administratorii pot modifica sarcini' },
					{ status: 403 }
				);
			}
			const task = await getService().updateTask(
				Number(params.id),
				volunteer.telegramId,
				fieldEdits
			);
			if (!body.status) return json(task);
		}

		if (body.status) {
			const task = await getService().setStatus(
				Number(params.id),
				body.status,
				volunteer.telegramId
			);
			return json(task);
		}
		return error(400, 'Nimic de actualizat');
	});
