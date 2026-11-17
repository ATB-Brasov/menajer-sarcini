import { getInitData } from '$lib/telegram';
import {
	STATUS_LABELS,
	ROLE_LABELS,
	volunteerName,
	isAdmin,
	formatDate,
	type AppNotification,
	type ChatMemberProfile,
	type DashboardSummary,
	type Group,
	type Department,
	type ChatLinkKind,
	type Note,
	type PointsEvent,
	type Project,
	type ProjectSummary,
	type Task,
	type TaskDetail,
	type TaskListItem,
	type TaskStatus,
	type TaskRootKind,
	type TaskSuggestion,
	type TaskShare,
	type NotificationOverride,
	type Tag,
	type TagStats,
	type Volunteer,
	type VolunteerRole
} from '$lib/types';

/**
 * Base URL of the REST API. In dev the Vite proxy forwards `/api` to the
 * same SvelteKit server, so an empty base works everywhere.
 */
export const API_URL = import.meta.env.VITE_API_URL ?? '';

/**
 * Dev-only impersonation id. Empty unless VITE_DEV_USER_ID is set, so a plain
 * browser doesn't silently authenticate as some leftover user.
 */
export const DEV_USER_ID = import.meta.env.DEV ? (import.meta.env.VITE_DEV_USER_ID ?? '') : '';

export class ApiError extends Error {
	constructor(
		public status: number,
		public code: string,
		message: string
	) {
		super(message);
	}
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
	const headers = new Headers(init.headers);
	headers.set('content-type', 'application/json');

	const initData = getInitData();
	if (initData) {
		headers.set('authorization', `tma ${initData}`);
	} else if (DEV_USER_ID) {
		// plain browser in dev: impersonate the volunteer set in VITE_DEV_USER_ID
		headers.set('x-dev-user-id', DEV_USER_ID);
	}

	const res = await fetch(`${API_URL}${path}`, { ...init, headers });
	const body = (await res.json().catch(() => null)) as
		{ error?: string; message?: string } | T | null;

	if (!res.ok) {
		const err = body as { error?: string; message?: string } | null;
		throw new ApiError(res.status, err?.error ?? 'unknown', err?.message ?? res.statusText);
	}
	return body as T;
}

export interface CreateTaskInput {
	title: string;
	description?: string | null;
	importance?: 'recommended' | 'normal' | 'priority' | 'urgent';
	kind?: 'task' | 'event';
	startDate?: string | null;
	deadline?: string | null;
	parentId?: number | null;
	projectId?: number | null;
	/** Explicit department root (§5) — wins over parent/chat inheritance. */
	departmentId?: number | null;
	neededAssignees?: number | null;
	requiresApproval?: boolean;
	bonus?: number;
	tags?: string[];
	assigneeIds?: number[];
}

export type TaskPatch = Omit<CreateTaskInput, 'title'> & { title?: string; status?: TaskStatus };

export const api = {
	listTasks: () => request<{ tasks: TaskListItem[]; summary: DashboardSummary }>('/api/tasks'),

	getTask: (id: number) => request<TaskDetail>(`/api/tasks/${id}`),

	createTask: (input: CreateTaskInput) =>
		request<Task>('/api/tasks', { method: 'POST', body: JSON.stringify(input) }),

	updateTask: (id: number, patch: TaskPatch) =>
		request<Task>(`/api/tasks/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),

	claimTask: (id: number) => request<Task>(`/api/tasks/${id}/accept`, { method: 'POST' }),

	raiseHand: (id: number) => request<{ ok: boolean }>(`/api/tasks/${id}/hand`, { method: 'POST' }),

	suggestTask: (id: number, targetKind: TaskRootKind, targetId: number) =>
		request<TaskSuggestion>(`/api/tasks/${id}/suggest`, {
			method: 'POST',
			body: JSON.stringify({ targetKind, targetId })
		}),

	decideSuggestion: (id: number, accept: boolean) =>
		request<Task>(`/api/tasks/${id}/suggestion`, {
			method: 'POST',
			body: JSON.stringify({ accept })
		}),

	listSuggestions: () =>
		request<{ suggestion: TaskSuggestion; task: TaskListItem }[]>('/api/suggestions'),

	shareTask: (id: number, departmentId: number) =>
		request<TaskShare[]>(`/api/tasks/${id}/share`, {
			method: 'PUT',
			body: JSON.stringify({ departmentId })
		}),

	revokeShare: (id: number, departmentId: number) =>
		request<TaskShare[]>(`/api/tasks/${id}/share/${departmentId}`, { method: 'DELETE' }),

	listCandidates: (id: number) => request<Volunteer[]>(`/api/tasks/${id}/candidates`),

	promoteCandidate: (id: number, volunteerId: number) =>
		request<Task>(`/api/tasks/${id}/candidates`, {
			method: 'POST',
			body: JSON.stringify({ volunteerId })
		}),

	addDependency: (id: number, blockedById: number) =>
		request<{ ok: boolean }>(`/api/tasks/${id}/deps`, {
			method: 'POST',
			body: JSON.stringify({ blockedById })
		}),

	removeDependency: (id: number, blockedById: number) =>
		request<{ ok: boolean }>(`/api/tasks/${id}/deps?blockedById=${blockedById}`, {
			method: 'DELETE'
		}),

	finishTask: (id: number) => request<Task>(`/api/tasks/${id}/finish`, { method: 'POST' }),

	refuseTask: (id: number) => request<Task>(`/api/tasks/${id}/refuse`, { method: 'POST' }),

	deleteTask: (id: number) =>
		request<{ ok: boolean; task: Task }>(`/api/tasks/${id}`, { method: 'DELETE' }),

	restoreTask: (id: number) => request<Task>(`/api/tasks/${id}/restore`, { method: 'POST' }),

	listTrash: () => request<TaskListItem[]>('/api/trash'),

	purgeTask: (id: number) => request<{ ok: boolean }>(`/api/trash/${id}`, { method: 'DELETE' }),

	cancelTask: (id: number) =>
		request<Task>(`/api/tasks/${id}`, {
			method: 'PATCH',
			body: JSON.stringify({ status: 'canceled' })
		}),

	uncancelTask: (id: number) =>
		request<Task>(`/api/tasks/${id}`, {
			method: 'PATCH',
			body: JSON.stringify({ status: 'idle' })
		}),

	addNote: (id: number, text: string) =>
		request<Note>(`/api/tasks/${id}/notes`, {
			method: 'POST',
			body: JSON.stringify({ text })
		}),

	getPoints: () => request<{ points: number; events: PointsEvent[] }>('/api/me/points'),

	myNotifications: () => request<AppNotification[]>('/api/me/notifications'),

	listNotificationOverrides: () => request<NotificationOverride[]>('/api/me/overrides'),

	setNotificationOverride: (
		target: { scopeKind: 'department' | 'project' | 'tag'; scopeId?: number; tag?: string },
		mode: 'all' | 'none'
	) =>
		request<NotificationOverride[]>('/api/me/overrides', {
			method: 'PUT',
			body: JSON.stringify({ ...target, mode })
		}),

	clearNotificationOverride: (target: {
		scopeKind: 'department' | 'project' | 'tag';
		scopeId?: number;
		tag?: string;
	}) =>
		request<NotificationOverride[]>('/api/me/overrides', {
			method: 'DELETE',
			body: JSON.stringify(target)
		}),

	listTags: () => request<Tag[]>('/api/tags'),

	createTag: (input: {
		name: string;
		scopeKind: 'global' | 'department' | 'project';
		scopeId?: number;
	}) => request<Tag>('/api/tags', { method: 'POST', body: JSON.stringify(input) }),

	me: () => request<Volunteer>('/api/me'),

	listVolunteers: () => request<Volunteer[]>('/api/volunteers'),

	createAccount: (input: {
		email: string;
		firstName?: string;
		lastName?: string;
		role?: VolunteerRole;
	}) =>
		request<{ volunteer: Volunteer; tempPassword: string }>('/api/volunteers', {
			method: 'POST',
			body: JSON.stringify(input)
		}),

	setRole: (id: number, role: VolunteerRole) =>
		request<Volunteer>(`/api/volunteers/${id}`, {
			method: 'PATCH',
			body: JSON.stringify({ role })
		}),

	setActive: (id: number, active: boolean) =>
		request<Volunteer>(`/api/volunteers/${id}`, {
			method: 'PATCH',
			body: JSON.stringify({ active })
		}),

	listGroups: () => request<(Group & { memberCount: number })[]>('/api/groups'),

	createGroup: (chatId: number, title?: string) =>
		request<Group>('/api/groups', {
			method: 'POST',
			body: JSON.stringify({ chatId, title })
		}),

	updateGroup: (
		id: number,
		patch: {
			department?: string | null;
			defaultTags?: string | null;
			defaultProjectId?: number | null;
			linkKind?: ChatLinkKind;
			linkId?: number | null;
		}
	) =>
		request<Group>(`/api/groups/${id}`, {
			method: 'PATCH',
			body: JSON.stringify(patch)
		}),

	groupMembers: (id: number) => request<ChatMemberProfile[]>(`/api/groups/${id}`),

	listDepartments: () => request<Department[]>('/api/departments'),

	createDepartment: (name: string) =>
		request<Department>('/api/departments', { method: 'POST', body: JSON.stringify({ name }) }),

	updateDepartment: (id: number, patch: { name?: string }) =>
		request<Department>(`/api/departments/${id}`, {
			method: 'PATCH',
			body: JSON.stringify(patch)
		}),

	deleteDepartment: (id: number) =>
		request<{ ok: boolean }>(`/api/departments/${id}`, { method: 'DELETE' }),

	addDepartmentMember: (id: number, volunteerId: number) =>
		request<Department>(`/api/departments/${id}/members`, {
			method: 'PUT',
			body: JSON.stringify({ volunteerId })
		}),

	removeDepartmentMember: (id: number, volunteerId: number) =>
		request<Department>(`/api/departments/${id}/members/${volunteerId}`, {
			method: 'DELETE'
		}),

	listProjects: () => request<ProjectSummary[]>('/api/projects'),

	createProject: (input: { title: string; description?: string }) =>
		request<Project>('/api/projects', { method: 'POST', body: JSON.stringify(input) }),

	getProject: (id: number) =>
		request<{ project: Project; followers: Volunteer[]; tasks: TaskListItem[] }>(
			`/api/projects/${id}`
		),

	updateProject: (
		id: number,
		patch: {
			title?: string;
			description?: string | null;
			status?: 'active' | 'archived';
			scope?: 'global' | 'department';
		}
	) => request<Project>(`/api/projects/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),

	linkProjectDepartment: (id: number, departmentId: number) =>
		request<{ departmentIds: number[] }>(`/api/projects/${id}/departments`, {
			method: 'PUT',
			body: JSON.stringify({ departmentId })
		}),

	unlinkProjectDepartment: (id: number, departmentId: number) =>
		request<{ departmentIds: number[] }>(`/api/projects/${id}/departments/${departmentId}`, {
			method: 'DELETE'
		}),

	addProjectLead: (id: number, volunteerId: number) =>
		request<Volunteer[]>(`/api/projects/${id}/leads`, {
			method: 'PUT',
			body: JSON.stringify({ volunteerId })
		}),

	removeProjectLead: (id: number, volunteerId: number) =>
		request<Volunteer[]>(`/api/projects/${id}/leads/${volunteerId}`, { method: 'DELETE' }),

	followProject: (id: number) =>
		request<{ ok: boolean }>(`/api/projects/${id}/follow`, { method: 'POST' }),

	unfollowProject: (id: number) =>
		request<{ ok: boolean }>(`/api/projects/${id}/follow`, { method: 'DELETE' }),

	preassign: (projectId: number, taskId: number, volunteerId: number) =>
		request<Task>(`/api/projects/${projectId}/preassign`, {
			method: 'POST',
			body: JSON.stringify({ taskId, volunteerId })
		}),

	login: (identifier: string, password: string) =>
		request<Volunteer>('/api/auth/login', {
			method: 'POST',
			body: JSON.stringify({ identifier, password })
		}),

	loginWithWidget: (user: {
		id: number;
		first_name?: string;
		last_name?: string;
		username?: string;
		auth_date: number;
		hash: string;
	}) =>
		request<Volunteer>('/api/auth/widget', {
			method: 'POST',
			body: JSON.stringify({ user })
		}),

	changePassword: (currentPassword: string | undefined, newPassword: string) =>
		request<{ ok: boolean }>('/api/auth/change-password', {
			method: 'POST',
			body: JSON.stringify({ currentPassword, newPassword })
		}),

	forgotPassword: (identifier: string) =>
		request<{ ok: boolean }>('/api/auth/forgot-password', {
			method: 'POST',
			body: JSON.stringify({ identifier })
		}),

	resetPassword: (identifier: string, code: string, newPassword: string) =>
		request<{ ok: boolean }>('/api/auth/reset-password', {
			method: 'POST',
			body: JSON.stringify({ identifier, code, newPassword })
		}),

	linkTelegram: (user: {
		id: number;
		first_name?: string;
		last_name?: string;
		username?: string;
		auth_date: number;
		hash: string;
	}) =>
		request<Volunteer>('/api/auth/link-telegram', {
			method: 'POST',
			body: JSON.stringify({ user })
		}),

	/** Exchanges Telegram initData (or the dev header) for a session cookie. */
	establishSession: () => request<Volunteer>('/api/auth/telegram', { method: 'POST' }),

	logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' })
};

export {
	STATUS_LABELS,
	ROLE_LABELS,
	volunteerName,
	isAdmin,
	formatDate,
	type Group,
	type Department,
	type ChatLinkKind,
	type ChatMemberProfile,
	type DashboardSummary,
	type Tag,
	type TagStats
};
export type { Task, TaskDetail, TaskListItem, TaskStatus, Note, Volunteer, VolunteerRole };
