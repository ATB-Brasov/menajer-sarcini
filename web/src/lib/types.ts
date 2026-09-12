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
	telegramId: number;
	firstName: string | null;
	lastName: string | null;
	username: string | null;
	role: VolunteerRole;
	points: number;
	createdAt: string;
}

/** Display name for a volunteer, falling back to id. */
export function volunteerName(v: Pick<Volunteer, 'firstName' | 'lastName' | 'telegramId'>): string {
	const name = [v.firstName, v.lastName].filter(Boolean).join(' ').trim();
	return name || `#${v.telegramId}`;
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
	deadline: string | null;
	startedAt: string | null;
	finishedAt: string | null;
	createdAt: string;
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
