import { json } from '@sveltejs/kit';
import {
	handle,
	getService,
	parseBody,
	requireVolunteer,
	projectDeptSchema
} from '$lib/server/api';
import type { RequestHandler } from './$types';

/** Links the project to a department (§7 eligibility + the D8 flip). */
export const PUT: RequestHandler = async ({ params, request, locals }) =>
	handle(async () => {
		const actor = await requireVolunteer(request, locals);
		const body = await parseBody(request, projectDeptSchema);
		const ids = await getService().linkProjectDepartment(
			Number(params.id),
			body.departmentId,
			actor.id
		);
		return json({ departmentIds: ids });
	});
