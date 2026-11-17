export type TaskStatus = 'idle' | 'working' | 'canceled' | 'finished' | 'stale';

export const STATUS_LABELS: Record<TaskStatus, string> = {
	idle: 'În așteptare',
	working: 'În lucru',
	canceled: 'Anulat',
	finished: 'Terminat',
	// Robotyaga §5.1/D10: a rejected suggestion awaiting edit+resuggest
	stale: 'Respinsă'
};

/**
 * How much a task/event matters (see the long-form doc on
 * `taskImportances` in the schema): Recomandat / Necesar / Prioritar / Urgent.
 * `normal` is the legacy spelling of the default level (Necesar).
 */
export type TaskImportance = 'recommended' | 'normal' | 'priority' | 'urgent';

export const IMPORTANCE_LABELS: Record<TaskImportance, string> = {
	recommended: 'Recomandat',
	normal: 'Necesar',
	priority: 'Prioritar',
	urgent: 'Urgent'
};

/** Deterministic points base per importance (see PLAN.md §2.6). */
export const IMPORTANCE_BASE: Record<TaskImportance, number> = {
	recommended: 5,
	normal: 10,
	priority: 15,
	urgent: 20
};

/**
 * Root level of a task/event (Robotyaga §5): global = whole organisation,
 * department/project = that scope's members. Mirrors `taskRootKinds` in the
 * DB schema (shared types can't import server modules).
 */
export type TaskRootKind = 'global' | 'department' | 'project';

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

/**
 * Organisation role (Robotyaga §4.1). The entity is still called a
 * volunteer; `member` names the *role* (baseline participants), distinct
 * from owner/administrator. Taskmaster derives from scope rows, not this.
 */
export type VolunteerRole = 'owner' | 'administrator' | 'member';

export const ROLE_LABELS: Record<VolunteerRole, string> = {
	owner: 'Proprietar',
	administrator: 'Administrator',
	member: 'Membru'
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
	return role === 'administrator' || role === 'owner';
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
	importance: TaskImportance;
	kind: TaskKind;
	/** Planned start (deliverable) or scheduled time (event). */
	startDate: string | null;
	/** Legacy single assignee (deprecated — see task_assignees). */
	assigneeId: number | null;
	/** Telegram chat id where the task was created (null: web/legacy tasks). */
	groupChatId: number | null;
	/**
	 * Message in that chat the task originates from: the replied-to message
	 * (used as description) or the creation command (null: web/legacy tasks).
	 */
	sourceMessageId: number | null;
	/** Work-breakdown parent (one level max). */
	parentId: number | null;
	/** Coordination scope (projects), independent of the hierarchy. */
	projectId: number | null;
	/**
	 * Explicit department root (web picker, §5): mutually exclusive with
	 * projectId and wins over parent/chat inheritance. Null everywhere else.
	 */
	departmentId?: number | null;
	/**
	 * Author (Robotyaga §5) — separate from the root level. Null only for
	 * legacy rows created before authorship was recorded and for ownerless
	 * databases.
	 */
	createdBy: number | null;
	/** Root level (Robotyaga §5): what defines the task's permissions. */
	rootKind: TaskRootKind;
	/** department/project id for scoped roots; null for global. */
	rootId: number | null;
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

/** The worth of a task before finishing: base + manual bonus. */
export function taskWorth(t: Pick<Task, 'importance' | 'points'>): number {
	return t.points;
}

/**
 * Deep link to the Telegram message the task was created from, or null when
 * there is nothing to link (web-created task, private chat, or a plain
 * `group` chat — those have no t.me message links, only supergroups do).
 */
export function telegramContextLink(
	t: Pick<Task, 'groupChatId' | 'sourceMessageId'>
): string | null {
	if (t.groupChatId === null || t.sourceMessageId === null) return null;
	// Supergroup ids are -100<chatId>; plain group ids (small negatives) and
	// private chats have no jumpable message links.
	if (t.groupChatId > -1_000_000_000_000) return null;
	const internalId = -t.groupChatId - 1_000_000_000_000;
	return `https://t.me/c/${internalId}/${t.sourceMessageId}`;
}

/** Final award if finished now: worth + early bonus (deliverables only). */
export function taskAward(
	t: Pick<Task, 'importance' | 'points' | 'kind' | 'deadline'>,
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
	/** Inside the suggestion flow (§5.1/D9): not claimable, hidden from some. */
	inFlow: boolean;
	/** Actively shared read-only with at least one department (§5.2). */
	shared: boolean;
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
/** A registry tag (Robotyaga §8) as list/follow UIs see it. */
export interface Tag {
	id: number;
	name: string;
	/** Where the tag is scoped; following targets global rows (D4). */
	scopeKind: 'global' | 'department' | 'project';
	scopeId: number;
}

/** Registry tag with display stats for the governance page (§8/D17). */
export interface TagStats extends Tag {
	/** Resolved scope title (department/project name); null for global. */
	scopeName: string | null;
	/** Members with an override on this tag row. */
	followers: number;
}

/** One allowed tag-creation scope for the current actor (canCreateTag). */
export interface TagScopeOption {
	/** "global" | "department:<id>" | "project:<id>" */
	value: string;
	label: string;
}

/**
 * One member's per-scope notification override (Robotyaga §9):
 * `all` = every importance, `none` = silence. Absence = the default
 * (urgent-only). Following a tag is exactly an override at `all` (D4).
 */
export interface NotificationOverride {
	scopeKind: 'department' | 'project' | 'tag';
	/** department/project id, or the tag registry id for `tag`. */
	scopeId: number;
	mode: 'all' | 'none';
}

/** Active share of a task with a department (§5.2) as the UI sees it. */
export interface TaskShare {
	departmentId: number;
	departmentName: string | null;
	sharedAt: string;
}

/** Active suggestion on a task (Robotyaga §5.1) as the UI sees it. */
export interface TaskSuggestion {
	id: number;
	taskId: number;
	/** The admin who proposed the transfer (may differ from the author). */
	suggestedBy: number;
	targetKind: TaskRootKind;
	/** The receiving scope's id (nullable column; always set by the flow). */
	targetId: number | null;
	/** Resolved target name (department/project title) for display. */
	targetName: string | null;
	/** pending = awaiting the receiver; rejected = task is now stale. */
	status: 'pending' | 'rejected';
	decidedAt: string | null;
	createdAt: string;
}

export interface TaskDetail extends TaskListItem {
	notes: Note[];
	subtasks: Task[];
	/** The task's active suggestion, when it is inside the flow (§5.1). */
	suggestion: TaskSuggestion | null;
	/** Active read-only shares with other departments (§5.2). */
	shares: TaskShare[];
}

/** Human-readable points breakdown, e.g. for the task page. */
export function pointsBreakdown(t: TaskListItem, finishedAt?: string | null): string {
	const parts = [`${IMPORTANCE_BASE[t.importance]} bază`];
	const bonus = t.points - IMPORTANCE_BASE[t.importance];
	if (bonus > 0) parts.push(`${bonus} bonus`);
	const early =
		t.kind === 'task' && t.deadline && finishedAt && new Date(t.deadline) > new Date(finishedAt)
			? EARLY_BONUS
			: 0;
	if (early > 0) parts.push(`${early} devans`);
	return parts.join(' + ');
}

export type TaskSortKey = 'relevance' | 'id' | 'time' | 'importance' | 'points';

/** Sort modes offered by the task list control. */
export const TASK_SORT_OPTIONS: { id: TaskSortKey; label: string }[] = [
	{ id: 'relevance', label: 'Relevanță' },
	{ id: 'id', label: 'Id' },
	{ id: 'time', label: 'Dată' },
	{ id: 'importance', label: 'Importanță' },
	{ id: 'points', label: 'Puncte' }
];

/** Direction a sort can be applied in; relevance ignores it. */
export type SortDirection = 'asc' | 'desc';

/**
 * Default direction per explicit sort key: ids and dates grow upward,
 * while points and importance show their biggest/most-important value first.
 */
export const SORT_DEFAULT_DIR: Record<Exclude<TaskSortKey, 'relevance'>, SortDirection> = {
	id: 'asc',
	time: 'asc',
	importance: 'desc',
	points: 'desc'
};

/** Importance filter state: one of the four importances, or all of them. */
export type ImportanceFilter = TaskImportance | 'all';

const IMPORTANCE_RANK: Record<TaskImportance, number> = {
	recommended: 0,
	normal: 1,
	priority: 2,
	urgent: 3
};

/** Soonest of startDate/deadline in ms, or null when the task has neither. */
function soonestTimeMs(t: Task): number | null {
	const times = [t.startDate, t.deadline]
		.filter((d): d is string => d !== null)
		.map((d) => new Date(d).getTime());
	return times.length ? Math.min(...times) : null;
}

/**
 * Stable comparator for task lists. Default ('relevance') pushes the most
 * important tasks first, then the ones with the nearest start/deadline; ties
 * by id.
 *
 * 'asc' is the literal direction per key (ids/dates increasing, points and
 * importance rank increasing); 'desc' reverses it. Undated tasks always sort
 * last for 'time', regardless of direction.
 */
export function compareTasks(
	a: Task,
	b: Task,
	key: TaskSortKey,
	dir: SortDirection = 'asc'
): number {
	if (key === 'relevance') {
		return (
			IMPORTANCE_RANK[b.importance] - IMPORTANCE_RANK[a.importance] ||
			compareTasks(a, b, 'time') ||
			a.id - b.id
		);
	}
	if (key === 'time') {
		const ta = soonestTimeMs(a);
		const tb = soonestTimeMs(b);
		if (ta !== null && tb !== null) {
			const diff = ta - tb;
			return dir === 'desc' ? -diff || a.id - b.id : diff || a.id - b.id;
		}
		if (ta === null && tb === null) return a.id - b.id;
		return ta === null ? 1 : -1;
	}
	let primary: number;
	switch (key) {
		case 'id':
			primary = a.id - b.id;
			break;
		case 'points':
			primary = a.points - b.points;
			break;
		case 'importance':
			primary = IMPORTANCE_RANK[a.importance] - IMPORTANCE_RANK[b.importance];
			break;
		default:
			primary = a.id - b.id;
			break;
	}
	if (dir === 'desc') primary = -primary;
	return primary || a.id - b.id;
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
/**
 * Join eligibility of a project (Robotyaga §3/§7): global = anyone may
 * join, department = only members of its linked departments. Mirrors
 * `projectScopes` in the DB schema.
 */
export type ProjectScope = 'global' | 'department';

export interface Project {
	id: number;
	title: string;
	description: string | null;
	createdBy: number | null;
	status: 'active' | 'archived';
	scope: ProjectScope;
	createdAt: string;
}

export interface ProjectSummary extends Project {
	taskCount: number;
	followerCount: number;
	following: boolean;
	/** Join eligibility for the viewer (D15/§7) — false hides the button. */
	canJoin: boolean;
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
/**
 * What a Telegram chat is bound to (Robotyaga §10): organisation (the
 * default), department, or project. Mirrors `chatLinkKinds` in the schema.
 */
export type ChatLinkKind = 'org' | 'department' | 'project';

export interface Group {
	id: number;
	chatId: number;
	title: string | null;
	department: string | null;
	defaultTags: string | null;
	/** Level binding (§10); `linkId` is the org/department/project id. */
	linkKind: ChatLinkKind;
	linkId: number;
	/** Tasks created in this chat land in this project unless one is picked. */
	defaultProjectId: number | null;
	createdAt: string;
}

/**
 * A durable team (Robotyaga §3/§6): the first level of task filtering and
 * ownership. Membership rows double as department-administration for
 * administrator-role members (glossary + decision D3).
 */
export interface Department {
	id: number;
	name: string;
	/** Member ids from department_members (owner + admins included). */
	memberIds: number[];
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
