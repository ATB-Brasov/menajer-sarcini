export type TaskStatus = 'idle' | 'working' | 'canceled' | 'finished';

export const STATUS_LABELS: Record<TaskStatus, string> = {
	idle: 'În așteptare',
	working: 'În lucru',
	canceled: 'Anulat',
	finished: 'Terminat'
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
	points: number;
	assigneeId: number | null;
	/** Telegram chat id where the task was created (null: web/legacy tasks). */
	groupChatId: number | null;
	deadline: string | null;
	startedAt: string | null;
	finishedAt: string | null;
	createdAt: string;
}

/** Task as listed on the dashboard, with the assignee's display name. */
export interface TaskListItem extends Task {
	assigneeName: string | null;
	/** Title of the registered group the task came from (null if unknown). */
	groupTitle: string | null;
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
