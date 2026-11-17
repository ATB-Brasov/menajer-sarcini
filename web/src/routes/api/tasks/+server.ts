import { json } from '@sveltejs/kit';
import { handle, getService, parseBody, requireVolunteer, createSchema } from '$lib/server/api';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ request, locals }) => {
	return handle(async () => {
		const volunteer = await requireVolunteer(request, locals);
		return json(await getService().listTasksForVolunteer(volunteer.id));
	});
};

export const POST: RequestHandler = async ({ request, locals }) =>
	handle(async () => {
		const volunteer = await requireVolunteer(request, locals);
		const body = await parseBody(request, createSchema);
		const task = await getService().createTask(
			{
				title: body.title,
				description: body.description,
				importance: body.importance,
				kind: body.kind,
				startDate: body.startDate,
				deadline: body.deadline,
				parentId: body.parentId,
				projectId: body.projectId,
				departmentId: body.departmentId,
				neededAssignees: body.neededAssignees,
				requiresApproval: body.requiresApproval,
				bonus: body.bonus,
				tags: body.tags,
				assigneeIds: body.assigneeIds
			},
			volunteer.id
		);
		return json(task, { status: 201 });
	});
