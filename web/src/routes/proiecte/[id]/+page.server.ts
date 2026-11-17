import { error } from '@sveltejs/kit';
import { getService } from '$lib/server/api';
import { canAssignProjectLead, canEditProject } from '$lib/server/core/permissions';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params, locals }) => {
	if (!locals.volunteer)
		return {
			project: null,
			tasks: [],
			followers: [],
			leads: [],
			volunteers: [],
			departments: [],
			projectDeptIds: [],
			canGovern: false,
			canAssignLeads: false
		};
	const service = getService();
	const id = Number(params.id);
	const project = await service.getProject(id);
	if (!project) error(404, 'Proiectul nu există');

	// Governance booleans computed server-side: the client never learns the
	// viewer's department memberships, so the engine decides here (§4.3).
	const context = await service.loadActorContext(locals.volunteer.id);
	const ref = await service.loadProjectRef(id);
	const canGovern = context !== null && canEditProject(context, ref);
	const canAssignLeads = context !== null && canAssignProjectLead(context, ref);

	const [tasks, followers, leads, volunteers, departments] = await Promise.all([
		service.listTasks(context ?? undefined),
		service.listProjectFollowers(id),
		service.listProjectLeads(id),
		service.listVolunteers(),
		service.listDepartments()
	]);
	return {
		project,
		followers,
		leads,
		volunteers,
		departments,
		projectDeptIds: ref.departmentIds,
		canGovern,
		canAssignLeads,
		tasks: tasks.filter((t) => t.projectId === id)
	};
};
