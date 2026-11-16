import { json } from '@sveltejs/kit';
import { handle, getService, parseBody, requireVolunteer, departmentSchema } from '$lib/server/api';
import type { RequestHandler } from './$types';

/** Departments with membership (Robotyaga §3). Readable by every member. */
export const GET: RequestHandler = async ({ request, locals }) =>
	handle(async () => {
		await requireVolunteer(request, locals);
		return json(await getService().listDepartments());
	});

/** Creation is owner-only — enforced in the service (§4.3). */
export const POST: RequestHandler = async ({ request, locals }) =>
	handle(async () => {
		const actor = await requireVolunteer(request, locals);
		const body = await parseBody(request, departmentSchema);
		const department = await getService().createDepartment(body.name, actor.id);
		return json(department, { status: 201 });
	});
