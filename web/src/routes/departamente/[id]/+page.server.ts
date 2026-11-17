import { error } from '@sveltejs/kit';
import { getService } from '$lib/server/api';
import { canDeleteDepartment, canEditDepartmentSettings } from '$lib/server/core/permissions';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params, locals }) => {
	// A visitor without a session gets the same 404 as an unknown id: the
	// route never reveals whether a department exists to the outside.
	if (!locals.volunteer) error(404, 'Departamentul nu există');

	const id = Number(params.id);
	if (!Number.isInteger(id) || id < 1) error(404, 'Departamentul nu există');

	const service = getService();
	const [departments, volunteers] = await Promise.all([
		service.listDepartments(),
		service.listVolunteers()
	]);
	const department = departments.find((d) => d.id === id);
	if (!department) error(404, 'Departamentul nu există');

	// Governance flags come from the permission engine (§4.2/§4.3) instead of
	// being re-decided in the client; task visibility stays in listTasks.
	const context = await service.loadActorContext(locals.volunteer.id);
	const canEdit = context !== null && canEditDepartmentSettings(context, id);
	const canDelete = context !== null && canDeleteDepartment(context);

	const [tasks, projects, candidateTaskIds] = await Promise.all([
		service.listTasks(context ?? undefined),
		service.listProjects(locals.volunteer.id),
		service.listCandidateTaskIds(locals.volunteer.id)
	]);

	// Linked projects (§7): the summary payload carries no department links,
	// so read the refs and keep the ones pointing back at this department.
	const refs = await Promise.all(
		projects.map(async (p) => ({ p, ref: await service.loadProjectRef(p.id) }))
	);

	return {
		// The viewer: the layout resolves the session too, but this page 404s
		// above when there is none, so the value is never null here.
		volunteer: locals.volunteer,
		department,
		volunteers,
		// Department-rooted tasks (§5): rootKind/rootId name the root level.
		tasks: tasks.filter((t) => t.rootKind === 'department' && t.rootId === id),
		projects: refs.filter(({ ref }) => ref.departmentIds.includes(id)).map(({ p }) => p),
		candidateTaskIds,
		canEdit,
		canDelete
	};
};
