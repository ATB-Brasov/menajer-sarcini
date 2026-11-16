import { json, error } from '@sveltejs/kit';
import { handle, getService, parseBody, requireVolunteer, taskPatchSchema } from '$lib/server/api';
import { isAdmin } from '$lib/types';
import type { RequestHandler } from './$types';

/** Soft-deletes a task: it moves to the trash, purged automatically later. */
export const DELETE: RequestHandler = async ({ params, request, locals }) =>
	handle(async () => {
		const volunteer = await requireVolunteer(request, locals);
		const task = await getService().trashTask(Number(params.id), volunteer.id);
		return json({ ok: true, task });
	});

export const PATCH: RequestHandler = async ({ params, request, locals }) =>
	handle(async () => {
		const volunteer = await requireVolunteer(request, locals);
		const body = await parseBody(request, taskPatchSchema);

		// Field edits are admin-only; status changes keep their own rules
		// (cancel: admin/owner or assignee — enforced in the service).
		const fieldEdits = {
			title: body.title,
			description: body.description,
			importance: body.importance,
			kind: body.kind,
			startDate: body.startDate,
			deadline: body.deadline,
			neededAssignees: body.neededAssignees,
			requiresApproval: body.requiresApproval,
			bonus: body.bonus,
			tags: body.tags,
			projectId: body.projectId,
			assigneeIds: body.assigneeIds
		};
		const hasFieldEdits = Object.values(fieldEdits).some((v) => v !== undefined);
		if (hasFieldEdits) {
			if (!isAdmin(volunteer.role)) {
				return json(
					{ error: 'forbidden', message: 'Doar administratorii pot modifica sarcini' },
					{ status: 403 }
				);
			}
			const task = await getService().updateTask(Number(params.id), volunteer.id, fieldEdits);
			if (!body.status) return json(task);
		}

		if (body.status) {
			const task = await getService().setStatus(Number(params.id), body.status, volunteer.id);
			return json(task);
		}
		return error(400, 'Nimic de actualizat');
	});
