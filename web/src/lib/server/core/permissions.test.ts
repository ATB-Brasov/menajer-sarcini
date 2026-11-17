import { describe, expect, it } from 'vitest';
import {
	canAcceptSuggestion,
	canAssignDepartmentAdministrator,
	canAssignScope,
	canCreateAt,
	canCreateDepartment,
	canCreateProject,
	canCreateTag,
	canDeleteDepartment,
	canDeleteTask,
	canEditDepartmentSettings,
	canEditMemberRole,
	canEditProject,
	canEditTask,
	canJoinProject,
	canLinkChat,
	canModifyMember,
	canShareTask,
	canAssignProjectLead,
	canSuggestTask,
	canWriteDepartmentMembership,
	isTaskmaster,
	type ActorContext,
	type ProjectRef,
	type TaskRef
} from './permissions';
import type { VolunteerRole } from '$lib/types';

function ctx(p: Partial<ActorContext> & { id: number; role: VolunteerRole }): ActorContext {
	return { departments: [], ledProjects: [], scopes: [], ...p };
}

// --- fixture actors ---------------------------------------------------------

const owner = ctx({ id: 1, role: 'owner' });
const stranger = ctx({ id: 2, role: 'member' });
const adminBare = ctx({ id: 3, role: 'administrator' });
const adminOfD1 = ctx({ id: 4, role: 'administrator', departments: [1] });
const adminOfD2 = ctx({ id: 5, role: 'administrator', departments: [2] });
const memberOfD1 = ctx({ id: 6, role: 'member', departments: [1] });
const leadOfP1 = ctx({ id: 7, role: 'member', ledProjects: [1] });
const leadOfP2 = ctx({ id: 8, role: 'member', ledProjects: [2] });
const masterGlobal = ctx({ id: 9, role: 'member', scopes: [{ kind: 'global', id: 0 }] });
const masterOfD1 = ctx({ id: 10, role: 'member', scopes: [{ kind: 'department', id: 1 }] });
const masterOfP1 = ctx({ id: 11, role: 'member', scopes: [{ kind: 'project', id: 1 }] });

// --- fixture targets --------------------------------------------------------

/** Project 1 is linked to department 1; project 2 is unlinked. */
const p1: ProjectRef = { id: 1, departmentIds: [1] };
const p2: ProjectRef = { id: 2, departmentIds: [] };

const globalTaskByStranger: TaskRef = { rootKind: 'global', rootId: null, createdBy: 2 };
const globalTaskByMaster: TaskRef = { rootKind: 'global', rootId: null, createdBy: 9 };
const d1TaskByMaster: TaskRef = { rootKind: 'department', rootId: 1, createdBy: 10 };
const d1TaskByOther: TaskRef = { rootKind: 'department', rootId: 1, createdBy: 6 };
const d2TaskByOther: TaskRef = { rootKind: 'department', rootId: 2, createdBy: 6 };
const p1TaskByOther: TaskRef = { rootKind: 'project', rootId: 1, createdBy: 6 };
const p1TaskByMaster: TaskRef = { rootKind: 'project', rootId: 1, createdBy: 11 };
const p2TaskByOther: TaskRef = { rootKind: 'project', rootId: 2, createdBy: 6 };

describe('permission engine — §4.3 member management', () => {
	it('role editing: owner + administrators only', () => {
		expect(canEditMemberRole(owner)).toBe(true);
		expect(canEditMemberRole(adminBare)).toBe(true);
		expect(canEditMemberRole(stranger)).toBe(false);
		expect(canEditMemberRole(leadOfP1)).toBe(false);
		expect(canEditMemberRole(masterOfD1)).toBe(false);
	});

	it('administrators can never target the owner; members never edit anyone', () => {
		expect(canModifyMember(adminBare, 'owner')).toBe(false);
		expect(canModifyMember(owner, 'owner')).toBe(true);
		expect(canModifyMember(adminBare, 'member')).toBe(true);
		expect(canModifyMember(adminOfD1, 'administrator')).toBe(true);
		expect(canModifyMember(stranger, 'member')).toBe(false);
	});
});

describe('permission engine — departments (owner-only layer)', () => {
	it('create/delete/assign-admin are owner-exclusive', () => {
		for (const actor of [adminBare, adminOfD1, stranger, leadOfP1]) {
			expect(canCreateDepartment(actor)).toBe(false);
			expect(canDeleteDepartment(actor)).toBe(false);
			expect(canAssignDepartmentAdministrator(actor)).toBe(false);
		}
		expect(canCreateDepartment(owner)).toBe(true);
		expect(canDeleteDepartment(owner)).toBe(true);
		expect(canAssignDepartmentAdministrator(owner)).toBe(true);
	});

	it('settings + membership: owner and the department’s own admins (D3)', () => {
		expect(canEditDepartmentSettings(owner, 1)).toBe(true);
		expect(canEditDepartmentSettings(adminOfD1, 1)).toBe(true);
		expect(canEditDepartmentSettings(adminOfD2, 1)).toBe(false);
		expect(canEditDepartmentSettings(adminBare, 1)).toBe(false);
		// plain membership writes: admins of that dept — but not plain members
		expect(canWriteDepartmentMembership(adminOfD1, 1)).toBe(true);
		expect(canWriteDepartmentMembership(adminBare, 1)).toBe(false);
		expect(canWriteDepartmentMembership(memberOfD1, 1)).toBe(false);
		expect(canWriteDepartmentMembership(stranger, 1)).toBe(false);
	});
});

describe('permission engine — projects', () => {
	it('create: owner + administrators (D14)', () => {
		expect(canCreateProject(owner)).toBe(true);
		expect(canCreateProject(adminBare)).toBe(true);
		expect(canCreateProject(stranger)).toBe(false);
		expect(canCreateProject(leadOfP1)).toBe(false);
	});

	it('edit: owner + linked admins + the project’s own lead (D8)', () => {
		expect(canEditProject(owner, p1)).toBe(true);
		expect(canEditProject(adminOfD1, p1)).toBe(true); // linked via dept 1
		expect(canEditProject(adminOfD2, p1)).toBe(false);
		expect(canEditProject(adminBare, p1)).toBe(false);
		expect(canEditProject(leadOfP1, p1)).toBe(true);
		expect(canEditProject(leadOfP2, p1)).toBe(false);
		expect(canEditProject(stranger, p1)).toBe(false);
		// unlinked project (pre-department era): admins keep rights until the
		// first department link makes D8 strict (transition decision)
		expect(canEditProject(adminOfD1, p2)).toBe(true);
		expect(canEditProject(adminBare, p2)).toBe(true);
		expect(canEditProject(stranger, p2)).toBe(false);
		expect(canEditProject(leadOfP1, p2)).toBe(false);
		expect(canEditProject(leadOfP2, p2)).toBe(true);
	});

	it('join eligibility (D15): global for all, linked-department for dept projects', () => {
		const globalP: ProjectRef & { scope: 'global' | 'department' } = {
			...p1,
			scope: 'global'
		};
		const deptP: ProjectRef & { scope: 'global' | 'department' } = { ...p1, scope: 'department' };
		expect(canJoinProject(stranger, globalP)).toBe(true);
		expect(canJoinProject(stranger, deptP)).toBe(false);
		expect(canJoinProject(memberOfD1, deptP)).toBe(true);
		expect(canJoinProject(adminOfD1, deptP)).toBe(true); // dept membership counts
		// eligibility, not power: an owner without membership uses the
		// membership write instead (D3) rather than the join gate
		expect(canJoinProject(owner, deptP)).toBe(false);
	});
});

describe('permission engine — taskmaster scopes (D5/D6)', () => {
	it('taskmaster is derived from holding any scope', () => {
		expect(isTaskmaster(masterGlobal)).toBe(true);
		expect(isTaskmaster(stranger)).toBe(false);
		expect(isTaskmaster(adminOfD1)).toBe(false); // admins don't need scopes
	});

	it('assignment: global → owner+admins; dept → its admins; project → +lead', () => {
		expect(canAssignScope(owner, { kind: 'global', id: 0 })).toBe(true);
		expect(canAssignScope(adminBare, { kind: 'global', id: 0 })).toBe(true);
		expect(canAssignScope(stranger, { kind: 'global', id: 0 })).toBe(false);

		expect(canAssignScope(adminOfD1, { kind: 'department', id: 1 })).toBe(true);
		expect(canAssignScope(adminOfD2, { kind: 'department', id: 1 })).toBe(false);
		expect(canAssignScope(adminBare, { kind: 'department', id: 1 })).toBe(false);

		expect(canAssignScope(leadOfP1, { kind: 'project', id: 1 }, p1)).toBe(true);
		expect(canAssignScope(adminOfD1, { kind: 'project', id: 1 }, p1)).toBe(true);
		expect(canAssignScope(adminBare, { kind: 'project', id: 1 }, p1)).toBe(false);
		expect(canAssignScope(adminOfD2, { kind: 'project', id: 1 }, p1)).toBe(false);
		// unknown project links → conservative deny for admins, leads unaffected
		expect(canAssignScope(adminOfD1, { kind: 'project', id: 1 })).toBe(false);
		expect(canAssignScope(leadOfP1, { kind: 'project', id: 1 })).toBe(true);
	});
});

describe('permission engine — create/edit/delete tasks (§4.3 rows)', () => {
	it('create at global root: owner + all admins + global scope holders', () => {
		expect(canCreateAt(owner, { kind: 'global', id: null })).toBe(true);
		expect(canCreateAt(adminBare, { kind: 'global', id: null })).toBe(true);
		expect(canCreateAt(masterGlobal, { kind: 'global', id: null })).toBe(true);
		expect(canCreateAt(stranger, { kind: 'global', id: null })).toBe(false);
		expect(canCreateAt(memberOfD1, { kind: 'global', id: null })).toBe(false);
	});

	it('create at department root: its admins + scoped taskmasters (D7 sibling)', () => {
		expect(canCreateAt(owner, { kind: 'department', id: 1 })).toBe(true);
		expect(canCreateAt(adminOfD1, { kind: 'department', id: 1 })).toBe(true);
		expect(canCreateAt(masterOfD1, { kind: 'department', id: 1 })).toBe(true);
		expect(canCreateAt(adminBare, { kind: 'department', id: 1 })).toBe(false);
		expect(canCreateAt(adminOfD2, { kind: 'department', id: 1 })).toBe(false);
		expect(canCreateAt(stranger, { kind: 'department', id: 1 })).toBe(false);
	});

	it('create at project root: lead + linked admins + scoped taskmasters (D8)', () => {
		expect(canCreateAt(owner, { kind: 'project', id: 1 }, p1)).toBe(true);
		expect(canCreateAt(leadOfP1, { kind: 'project', id: 1 }, p1)).toBe(true);
		expect(canCreateAt(adminOfD1, { kind: 'project', id: 1 }, p1)).toBe(true);
		expect(canCreateAt(masterOfP1, { kind: 'project', id: 1 }, p1)).toBe(true);
		expect(canCreateAt(adminBare, { kind: 'project', id: 1 }, p1)).toBe(false);
		expect(canCreateAt(leadOfP1, { kind: 'project', id: 2 }, p2)).toBe(false);
		expect(canCreateAt(stranger, { kind: 'project', id: 1 }, p1)).toBe(false);
		// unlinked-project transition applies to creation too
		expect(canCreateAt(adminBare, { kind: 'project', id: 2 }, p2)).toBe(true);
		expect(canCreateAt(stranger, { kind: 'project', id: 2 }, p2)).toBe(false);
	});

	it('edit global-root tasks: owner + admins; taskmasters only their own', () => {
		expect(canEditTask(owner, globalTaskByStranger)).toBe(true);
		expect(canEditTask(adminBare, globalTaskByStranger)).toBe(true);
		expect(canEditTask(masterGlobal, globalTaskByMaster)).toBe(true);
		expect(canEditTask(masterGlobal, globalTaskByStranger)).toBe(false);
		expect(canEditTask(stranger, globalTaskByStranger)).toBe(false);
	});

	it('edit department-root tasks: that dept’s admins only + scoped authors', () => {
		expect(canEditTask(owner, d1TaskByOther)).toBe(true);
		expect(canEditTask(adminOfD1, d1TaskByOther)).toBe(true);
		expect(canEditTask(adminOfD1, d2TaskByOther)).toBe(false); // other dept
		expect(canEditTask(adminBare, d1TaskByOther)).toBe(false);
		expect(canEditTask(masterOfD1, d1TaskByMaster)).toBe(true);
		expect(canEditTask(masterOfD1, d1TaskByOther)).toBe(false); // not theirs
		expect(canEditTask(memberOfD1, d1TaskByOther)).toBe(false); // plain member
		expect(canEditTask(stranger, d1TaskByOther)).toBe(false);
	});

	it('edit project-root tasks: lead + linked admins + scoped authors (D8)', () => {
		expect(canEditTask(owner, p1TaskByOther)).toBe(true);
		expect(canEditTask(leadOfP1, p1TaskByOther)).toBe(true);
		expect(canEditTask(adminOfD1, p1TaskByOther, p1)).toBe(true);
		expect(canEditTask(adminBare, p1TaskByOther, p1)).toBe(false);
		expect(canEditTask(adminOfD2, p1TaskByOther, p1)).toBe(false); // linked elsewhere
		expect(canEditTask(masterOfP1, p1TaskByMaster, p1)).toBe(true);
		expect(canEditTask(masterOfP1, p1TaskByOther, p1)).toBe(false);
		expect(canEditTask(memberOfD1, p1TaskByOther, p1)).toBe(false);
		// unlinked project: every admin keeps rights (transition)
		expect(canEditTask(adminBare, p2TaskByOther, p2)).toBe(true);
		expect(canEditTask(adminOfD2, p2TaskByOther, p2)).toBe(true);
		expect(canEditTask(stranger, p2TaskByOther, p2)).toBe(false);
		// admin without the project ref loaded → no links to inspect → strict
		expect(canEditTask(adminOfD1, p1TaskByOther)).toBe(false);
	});

	it('delete follows edit (§4.3 has no delete-only cells)', () => {
		expect(canDeleteTask(adminOfD1, d1TaskByOther)).toBe(canEditTask(adminOfD1, d1TaskByOther));
		expect(canDeleteTask(adminOfD1, d2TaskByOther)).toBe(false);
		expect(canDeleteTask(owner, d2TaskByOther)).toBe(true);
	});
});

describe('permission engine — suggestions, tags, chats', () => {
	it('suggesting out: owner + administrators (§4.3)', () => {
		expect(canSuggestTask(owner)).toBe(true);
		expect(canSuggestTask(adminBare)).toBe(true);
		expect(canSuggestTask(stranger)).toBe(false);
		expect(canSuggestTask(leadOfP1)).toBe(false);
	});

	it('sharing: owning dept only — owner, that dept own admins, dept-rooted tasks (§5.2)', () => {
		const deptTask: TaskRef = { rootKind: 'department', rootId: 1, createdBy: 6 };
		const projectTask: TaskRef = { rootKind: 'project', rootId: 1, createdBy: 6 };
		const globalTask: TaskRef = { rootKind: 'global', rootId: null, createdBy: 6 };

		expect(canShareTask(owner, deptTask)).toBe(true);
		expect(canShareTask(adminOfD1, deptTask)).toBe(true); // admin + member of X
		expect(canShareTask(adminBare, deptTask)).toBe(false);
		expect(canShareTask(adminOfD2, deptTask)).toBe(false); // other dept
		expect(canShareTask(memberOfD1, deptTask)).toBe(false); // membership ≠ admin
		expect(canShareTask(leadOfP1, deptTask)).toBe(false);
		// only dept-rooted tasks are shareable
		expect(canShareTask(owner, globalTask)).toBe(false);
		expect(canShareTask(owner, projectTask)).toBe(false);
	});

	it('lead assignment: owner + linked admins (transition covers unlinked projects)', () => {
		// p1 is linked to dept 1; p2 is unlinked (pre-department era)
		expect(canAssignProjectLead(owner, p1)).toBe(true);
		expect(canAssignProjectLead(adminOfD1, p1)).toBe(true); // linked via dept 1
		expect(canAssignProjectLead(adminBare, p1)).toBe(false); // admin, but no dept overlaps
		expect(canAssignProjectLead(adminOfD2, p1)).toBe(false); // other dept
		// unlinked project: any admin may seed the first leadership (transition)
		expect(canAssignProjectLead(adminBare, p2)).toBe(true);
		// plain members and leads never appoint leads
		expect(canAssignProjectLead(stranger, p1)).toBe(false);
		expect(canAssignProjectLead(leadOfP1, p1)).toBe(false);
		expect(canAssignProjectLead(memberOfD1, p1)).toBe(false);
	});

	it('accepting a suggestion: receiving dept admins, project leads, owner (§5.1)', () => {
		expect(canAcceptSuggestion(owner, { kind: 'department', id: 1 })).toBe(true);
		expect(canAcceptSuggestion(adminOfD1, { kind: 'department', id: 1 })).toBe(true);
		expect(canAcceptSuggestion(adminOfD2, { kind: 'department', id: 1 })).toBe(false);
		expect(canAcceptSuggestion(memberOfD1, { kind: 'department', id: 1 })).toBe(false);
		expect(canAcceptSuggestion(leadOfP1, { kind: 'project', id: 1 })).toBe(true);
		expect(canAcceptSuggestion(adminOfD1, { kind: 'project', id: 1 })).toBe(false); // admin≠lead
		expect(canAcceptSuggestion(stranger, { kind: 'department', id: 1 })).toBe(false);
	});

	it('tags (D17): global → any admin; scoped → that scope’s admins/lead', () => {
		expect(canCreateTag(adminBare, { kind: 'global', id: 0 })).toBe(true);
		expect(canCreateTag(stranger, { kind: 'global', id: 0 })).toBe(false);
		expect(canCreateTag(adminOfD1, { kind: 'department', id: 1 })).toBe(true);
		expect(canCreateTag(adminBare, { kind: 'department', id: 1 })).toBe(false);
		expect(canCreateTag(leadOfP1, { kind: 'project', id: 1 }, p1)).toBe(true);
		expect(canCreateTag(adminOfD1, { kind: 'project', id: 1 }, p1)).toBe(true);
		expect(canCreateTag(leadOfP2, { kind: 'project', id: 1 }, p1)).toBe(false);
	});

	it('chat linking: any administrator (D18)', () => {
		expect(canLinkChat(owner)).toBe(true);
		expect(canLinkChat(adminBare)).toBe(true);
		expect(canLinkChat(stranger)).toBe(false);
		expect(canLinkChat(leadOfP1)).toBe(false);
	});
});
