/**
 * Robotyaga permission engine (spec §4.2/§4.3) as pure functions.
 *
 * Every §4.3 matrix cell reduces to a check over four facts about the actor
 * (role, department memberships, project leads, taskmaster scopes) plus the
 * target's root level. No DB, no I/O — the service layer assembles contexts
 * and targets, this module decides. Covered cell-by-cell by
 * permissions.test.ts.
 *
 * Standing invariants (§4.2):
 *  - destructive/administrative actions by administrators cannot target the
 *    owner (canModifyMember);
 *  - the owner can act on everything (every check starts with owner);
 *  - taskmasters manage only tasks they authored, within their scopes (D5).
 */
import type { TaskRootKind, VolunteerRole } from '$lib/types';

/** What we know about the acting member (assembled by the service layer). */
export interface ActorContext {
	id: number;
	role: VolunteerRole;
	/** Departments the actor belongs to — for administrators this is also
	 * their department-administration scope (decision D3). */
	departments: number[];
	/** Projects the actor leads (project_leads rows). */
	ledProjects: number[];
	/** Taskmaster scopes; the global scope is stored as id 0 (schema sentinel). */
	scopes: { kind: TaskRootKind; id: number }[];
}

/** A project as the permission layer sees it. */
export interface ProjectRef {
	id: number;
	/** Linked departments (project_departments) — empty until dept-linked. */
	departmentIds: number[];
}

/** A task as the permission layer sees it (root level + authorship). */
export interface TaskRef {
	rootKind: TaskRootKind;
	/** department/project id for scoped roots; null for global. */
	rootId: number | null;
	createdBy: number | null;
}

// --- primitives -------------------------------------------------------------

export function isOwner(actor: ActorContext): boolean {
	return actor.role === 'owner';
}

export function isAdministrator(actor: ActorContext): boolean {
	return actor.role === 'administrator';
}

/** Derived, not a role (D5): holding any scope makes a member a taskmaster. */
export function isTaskmaster(actor: ActorContext): boolean {
	return actor.scopes.length > 0;
}

function hasScope(actor: ActorContext, kind: TaskRootKind, id: number): boolean {
	return actor.scopes.some((s) => s.kind === kind && s.id === id);
}

/** Department administration = administrator-role + membership (D3 gloss). */
function administers(actor: ActorContext, departmentId: number): boolean {
	return isAdministrator(actor) && actor.departments.includes(departmentId);
}

/** Administrator power over a project = via one of its linked departments.
 * Transitional (decision, visibility slice): while a project has NO
 * department links at all — the pre-department era — administrators keep
 * their previous org-wide project rights; the first link makes D8 strict. */
function adminLinked(actor: ActorContext, project: ProjectRef): boolean {
	if (!isAdministrator(actor)) return false;
	if (project.departmentIds.length === 0) return true;
	return project.departmentIds.some((d) => actor.departments.includes(d));
}

// --- member management ------------------------------------------------------

/** Invariant: administrators' actions can never target the owner (§4.2) —
 * and only roles with edit rights may modify anyone at all. */
export function canModifyMember(actor: ActorContext, targetRole: VolunteerRole): boolean {
	return canEditMemberRole(actor) && (isOwner(actor) || targetRole !== 'owner');
}

export function canEditMemberRole(actor: ActorContext): boolean {
	return isOwner(actor) || isAdministrator(actor);
}

// --- departments ------------------------------------------------------------

export function canCreateDepartment(actor: ActorContext): boolean {
	return isOwner(actor);
}

export function canDeleteDepartment(actor: ActorContext): boolean {
	return isOwner(actor);
}

/** Assigning the department-administrator *assignment* is owner-only (§4.2);
 * plain membership writes are owner + the dept's admins (D3). */
export function canAssignDepartmentAdministrator(actor: ActorContext): boolean {
	return isOwner(actor);
}

export function canWriteDepartmentMembership(actor: ActorContext, departmentId: number): boolean {
	return isOwner(actor) || administers(actor, departmentId);
}

/** Department settings — editable list still open (§11). */
export function canEditDepartmentSettings(actor: ActorContext, departmentId: number): boolean {
	return isOwner(actor) || administers(actor, departmentId);
}

// --- projects ---------------------------------------------------------------

/** Creation: owner + administrators (D14). */
export function canCreateProject(actor: ActorContext): boolean {
	return isOwner(actor) || isAdministrator(actor);
}

/** §4.3: owner, linked administrators, the project's own lead (D8 sibling). */
export function canEditProject(actor: ActorContext, project: ProjectRef): boolean {
	return isOwner(actor) || adminLinked(actor, project) || actor.ledProjects.includes(project.id);
}

/** Join eligibility (D15): everyone for global; linked-department members
 * for department-specific projects. The act of joining is self-service. */
export function canJoinProject(
	actor: ActorContext,
	project: ProjectRef & { scope: 'global' | 'department' }
): boolean {
	if (project.scope === 'global') return true;
	return project.departmentIds.some((d) => actor.departments.includes(d));
}

// --- taskmaster scopes ------------------------------------------------------

/** Who may grant a scope (D6): global → owner+any admin; department → owner+
 * its admins; project → owner+linked admins+lead. */
export function canAssignScope(
	actor: ActorContext,
	scope: { kind: TaskRootKind; id: number },
	project?: ProjectRef
): boolean {
	if (isOwner(actor)) return true;
	switch (scope.kind) {
		case 'global':
			return isAdministrator(actor);
		case 'department':
			return administers(actor, scope.id);
		case 'project':
			// The lead's own power needs no department links; admin linking does.
			if (actor.ledProjects.includes(scope.id)) return true;
			if (project === undefined) return false;
			return adminLinked(actor, project);
	}
}

// --- task roots -------------------------------------------------------------

/** Who may create a task rooted at this level (§4.3 rows + D7/D8). */
export function canCreateAt(
	actor: ActorContext,
	root: { kind: TaskRootKind; id: number | null },
	project?: ProjectRef
): boolean {
	if (isOwner(actor)) return true;
	switch (root.kind) {
		case 'global':
			// D7: owner + all administrators; global-scope holders create their own.
			return isAdministrator(actor) || hasScope(actor, 'global', 0);
		case 'department':
			if (root.id === null) return false;
			return administers(actor, root.id) || hasScope(actor, 'department', root.id);
		case 'project': {
			// D8: lead + owner + linked administrators + project-scope holders.
			if (root.id === null) return false;
			if (actor.ledProjects.includes(root.id)) return true;
			if (project === undefined) return false;
			return adminLinked(actor, project) || hasScope(actor, 'project', root.id);
		}
	}
}

/**
 * Who may edit/delete a task (§4.3):
 *  - owner: everything, any root;
 *  - administrators: global roots (D7), their own departments, projects
 *    linked to their departments (D8) — never another department;
 *  - taskmaster-scope holders: only tasks they authored, only at roots
 *    their scope covers (§4.2);
 *  - plain members: nothing.
 * Deletion has no extra cells in §4.3 — delete = edit.
 */
export function canEditTask(actor: ActorContext, task: TaskRef, project?: ProjectRef): boolean {
	if (isOwner(actor)) return true;
	switch (task.rootKind) {
		case 'global':
			if (isAdministrator(actor)) return true;
			return hasScope(actor, 'global', 0) && task.createdBy === actor.id;
		case 'department': {
			if (task.rootId === null) return false;
			if (administers(actor, task.rootId)) return true;
			return hasScope(actor, 'department', task.rootId) && task.createdBy === actor.id;
		}
		case 'project': {
			if (task.rootId === null) return false;
			if (actor.ledProjects.includes(task.rootId)) return true;
			if (project === undefined) return false;
			if (adminLinked(actor, project)) return true;
			return hasScope(actor, 'project', task.rootId) && task.createdBy === actor.id;
		}
	}
}

/** §4.3 shows no delete-only cells: delete follows the same rules. */
export function canDeleteTask(actor: ActorContext, task: TaskRef, project?: ProjectRef): boolean {
	return canEditTask(actor, task, project);
}

// --- suggestions ------------------------------------------------------------

/** Suggesting out of your own scope: owner + administrators (§4.3). */
export function canSuggestTask(actor: ActorContext): boolean {
	return isOwner(actor) || isAdministrator(actor);
}

/**
 * Sharing is an act of the OWNING department (§5.2): only department-rooted
 * tasks can be shared, and only the owner or that department's own
 * administrators may share/revoke. Read-only receivers never convert.
 */
export function canShareTask(actor: ActorContext, task: TaskRef): boolean {
	if (task.rootKind !== 'department' || task.rootId === null) return false;
	return isOwner(actor) || administers(actor, task.rootId);
}

/**
 * Assigning project LEADS is administrators' work (§7/§4.3): the owner or a
 * linked administrator — with the unlinked-project transition, so any admin
 * may seed the first leadership before the first department link makes D8
 * strict. Leads themselves do NOT appoint other leads (the spec grants them
 * only scope assignment); leaving is handled in the service (self-removal).
 */
export function canAssignProjectLead(actor: ActorContext, project: ProjectRef): boolean {
	if (isOwner(actor)) return true;
	return isAdministrator(actor) && adminLinked(actor, project);
}

/** Accepting a suggestion publishes it into the target (§5.1): the receiving
 * department's admins, or the project's lead — owner included. */
export function canAcceptSuggestion(
	actor: ActorContext,
	target: { kind: TaskRootKind; id: number | null }
): boolean {
	if (isOwner(actor)) return true;
	if (target.id === null) return false;
	if (target.kind === 'department') return administers(actor, target.id);
	if (target.kind === 'project') return actor.ledProjects.includes(target.id);
	return false;
}

// --- tags (D17) -------------------------------------------------------------

/** Global tags: any administrator. Scoped tags: that scope's admins/lead. */
export function canCreateTag(
	actor: ActorContext,
	scope: { kind: TaskRootKind; id: number },
	project?: ProjectRef
): boolean {
	if (isOwner(actor)) return true;
	switch (scope.kind) {
		case 'global':
			return isAdministrator(actor);
		case 'department':
			return administers(actor, scope.id);
		case 'project':
			if (actor.ledProjects.includes(scope.id)) return true;
			if (project === undefined) return false;
			return adminLinked(actor, project);
	}
}

// --- chats (D18) ------------------------------------------------------------

/** Any admin may link a chat to a level (today's /setgrup trust model). */
export function canLinkChat(actor: ActorContext): boolean {
	return isOwner(actor) || isAdministrator(actor);
}
