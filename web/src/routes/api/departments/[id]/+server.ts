import { json } from '@sveltejs/kit';
import {
	handle,
	getService,
	parseBody,
	requireVolunteer,
	departmentPatchSchema
} from '$lib/server/api';
import type { RequestHandler } from './$types';

/** Settings edit: owner + the department's own admins (§4.2). */
export const PATCH: RequestHandler = async ({ params, request, locals }) =>
	handle(async () => {
		const actor = await requireVolunteer(request, locals);
		const body = await parseBody(request, departmentPatchSchema);
		const department = await getService().updateDepartment(Number(params.id), body, actor.id);
		return json(department);
	});

/** Deletion: owner-only, refuses while in use (§4.3). */
export const DELETE: RequestHandler = async ({ params, request, locals }) =>
	handle(async () => {
		const actor = await requireVolunteer(request, locals);
		await getService().deleteDepartment(Number(params.id), actor.id);
		return json({ ok: true });
	});
