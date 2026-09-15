export type TaskStatus = 'idle' | 'working' | 'canceled' | 'finished';

export const STATUS_LABELS: Record<TaskStatus, string> = {
	idle: 'În așteptare',
	working: 'În lucru',
	canceled: 'Anulat',
	finished: 'Terminat'
};

export type TaskUrgency = 'low' | 'normal' | 'high';

export const URGENCY_LABELS: Record<TaskUrgency, string> = {
	low: 'Scăzută',
	normal: 'Normală',
	high: 'Urgentă'
};

/** Deterministic points base per urgency (see PLAN.md §2.6). */
export const URGENCY_BASE: Record<TaskUrgency, number> = { low: 5, normal: 10, high: 20 };

/** Bonus for finishing a deadline-bound deliverable early. */
export const EARLY_BONUS = 5;

/** How long a trashed task stays in the trash before permanent deletion. */
export const TRASH_RETENTION_MS = 7 * 24 * 3600_000;

/** Human label for the retention period (shown next to delete/trash actions). */
export const TRASH_RETENTION_LABEL = '7 zile';

/** When a trashed task is permanently deleted (deletedAt + retention). */
export function trashPurgesAt(deletedAt: string): string {
	return new Date(new Date(deletedAt).getTime() + TRASH_RETENTION_MS).toISOString();
}

export type TaskKind = 'task' | 'event';

export const KIND_LABELS: Record<TaskKind, string> = {
	task: 'Sarcină',
	event: 'Eveniment'
};

export type VolunteerRole = 'owner' | 'admin' | 'volunteer';

export const ROLE_LABELS: Record<VolunteerRole, string> = {
	owner: 'Proprietar',
	admin: 'Administrator',
	volunteer: 'Voluntar'
};

export interface Volunteer {
	/** Stable internal account id, independent of any login provider. */
	id: number;
	/** Telegram identity (null for web-only accounts). */
	telegramId: number | null;
	firstName: string | null;
	lastName: string | null;
	username: string | null;
	email: string | null;
	role: VolunteerRole;
	points: number;
	active: boolean;
	mustSetPassword: boolean;
	/** Whether the account has a password set (never the hash itself). */
	hasPassword: boolean;
	createdAt: string;
}

/** Display name for a volunteer, falling back to the internal id. */
export function volunteerName(v: Pick<Volunteer, 'firstName' | 'lastName' | 'id'>): string {
	const name = [v.firstName, v.lastName].filter(Boolean).join(' ').trim();
	return name || `#${v.id}`;
}

/** Admins and owners share elevated permissions. */
export function isAdmin(role: VolunteerRole): boolean {
	return role === 'admin' || role === 'owner';
}

/** Human-friendly date in Romanian, or '—' for null. */
export function formatDate(iso: string | null): string {
	if (!iso) return '—';
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return iso;
	return d.toLocaleString('ro-RO', {
		day: 'numeric',
		month: 'short',
		year: 'numeric',
		hour: '2-digit',
		minute: '2-digit'
	});
}

export interface Task {
	id: number;
	title: string;
	description: string | null;
	status: TaskStatus;
	/** Stored worth (base + bonus); overwritten with the final award at finish. */
	points: number;
	urgency: TaskUrgency;
	kind: TaskKind;
	/** Planned start (deliverable) or scheduled time (event). */
	startDate: string | null;
	/** Legacy single assignee (deprecated — see task_assignees). */
	assigneeId: number | null;
	/** Telegram chat id where the task was created (null: web/legacy tasks). */
	groupChatId: number | null;
	/** Work-breakdown parent (one level max). */
	parentId: number | null;
	/** Coordination scope (projects), independent of the hierarchy. */
	projectId: number | null;
	/** null = uncapped. */
	neededAssignees: number | null;
	requiresApproval: boolean;
	/** Free-form tags. */
	tags: string[];
	deadline: string | null;
	startedAt: string | null;
	finishedAt: string | null;
	/** Soft-delete marker: null while active, set while the task sits in the trash. */
	deletedAt: string | null;
	createdAt: string;
}

/** The worth of a task before finishing: base + admin bonus. */
export function taskWorth(t: Pick<Task, 'urgency' | 'points'>): number {
	return t.points;
}

/** Final award if finished now: worth + early bonus (deliverables only). */
export function taskAward(
	t: Pick<Task, 'urgency' | 'points' | 'kind' | 'deadline'>,
	finishedAt: Date = new Date()
): number {
	const early =
		t.kind === 'task' && t.deadline && new Date(t.deadline).getTime() > finishedAt.getTime()
			? EARLY_BONUS
			: 0;
	return t.points + early;
}

/** Task as listed on the dashboard: multi-assignee, blockers, subtask progress. */
export interface TaskListItem extends Task {
	assigneeIds: number[];
	/** Display names, parallel to assigneeIds. */
	assigneeNames: string[];
	/** Open hand-raises for curated tasks. */
	candidateCount: number;
	subtaskTotal: number;
	/** Subtasks not yet finished/canceled. */
	subtaskOpen: number;
	/** Open blockers (not finished/canceled). */
	blockedBy: { id: number; title: string; status: TaskStatus }[];
	/** Title of the registered group the task came from (null if unknown). */
	groupTitle: string | null;
	/** Title of the parent task (null for roots). */
	parentTitle: string | null;
	/** Title of the project the task belongs to (null if none). */
	projectTitle: string | null;
}

/** Full task-page payload: list data plus notes and the subtask list. */
export interface TaskDetail extends TaskListItem {
	notes: Note[];
	subtasks: Task[];
}

/** Human-readable points breakdown, e.g. for the task page. */
export function pointsBreakdown(t: TaskListItem, finishedAt?: string | null): string {
	const parts = [`${URGENCY_BASE[t.urgency]} bază`];
	const bonus = t.points - URGENCY_BASE[t.urgency];
	if (bonus > 0) parts.push(`${bonus} bonus`);
	const early =
		t.kind === 'task' && t.deadline && finishedAt && new Date(t.deadline) > new Date(finishedAt)
			? EARLY_BONUS
			: 0;
	if (early > 0) parts.push(`${early} devans`);
	return parts.join(' + ');
}

/**
 * Reconciled dashboard numbers, computed in one query-backed pass.
 * The ratio is personal: my finished tasks / my assigned non-canceled tasks.
 */
export interface DashboardSummary {
	finished: number;
	total: number;
	/** My tasks currently in progress. */
	inProgress: number;
}

/** Short human-friendly date (e.g. '12 sep') for compact UI. */
export function formatShortDate(iso: string): string {
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return iso;
	return d.toLocaleDateString('ro-RO', { day: 'numeric', month: 'short' });
}

/** Compact date+time for metadata chips (e.g. «18 sep, 18:00»). */
export function formatDateTime(iso: string | null): string {
	if (!iso) return '—';
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return iso;
	const date = d.toLocaleDateString('ro-RO', { day: 'numeric', month: 'short' });
	const time = d.toLocaleTimeString('ro-RO', { hour: '2-digit', minute: '2-digit' });
	return `${date}, ${time}`;
}

export interface Note {
	id: number;
	taskId: number;
	authorId: number | null;
	text: string;
	createdAt: string;
}

export interface TaskWithNotes extends Task {
	notes: Note[];
}

/** A coordination layer above tasks: no deliverable, no points. */
export interface Project {
	id: number;
	title: string;
	description: string | null;
	createdBy: number | null;
	status: 'active' | 'archived';
	createdAt: string;
}

export interface ProjectSummary extends Project {
	taskCount: number;
	followerCount: number;
	following: boolean;
}

/** One ledger entry: why a volunteer has the points they have. */
export interface PointsEvent {
	id: number;
	volunteerId: number;
	taskId: number;
	amount: number;
	reason: string;
	createdAt: string;
}

/** Human-readable label for a ledger reason. */
export const POINTS_REASON_LABELS: Record<string, string> = {
	finish: 'Sarcină terminată',
	finish_early: 'Sarcină terminată devans'
};

/** A volunteer notification (project activity), delivered by bot DM + in-app log. */
export interface AppNotification {
	id: number;
	volunteerId: number;
	text: string;
	sentAt: string | null;
	createdAt: string;
}

/** A registered Telegram group with per-group defaults (department, tags). */
export interface Group {
	id: number;
	chatId: number;
	title: string | null;
	department: string | null;
	defaultTags: string | null;
	createdAt: string;
}

/** Cached roster entry: a Telegram user who interacted in a registered group. */
export interface ChatMemberProfile {
	chatId: number;
	userId: number;
	firstName: string | null;
	lastName: string | null;
	username: string | null;
	status: string;
	updatedAt: string;
}
