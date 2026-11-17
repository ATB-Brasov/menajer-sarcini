import { relations, sql } from 'drizzle-orm';
import {
	index,
	integer,
	primaryKey,
	sqliteTable,
	text,
	uniqueIndex,
	type AnySQLiteColumn
} from 'drizzle-orm/sqlite-core';

/**
 * Organisation roles (Robotyaga §4.1): owner, administrator, member.
 * "Taskmaster" is deliberately not a role — it derives from holding
 * taskmaster_scopes rows (decision D5). Legacy values `admin`/`volunteer`
 * are data-transformed by migration 0014.
 */
export const volunteerRoles = ['owner', 'administrator', 'member'] as const;
export type VolunteerRole = (typeof volunteerRoles)[number];

export const taskImportances = ['recommended', 'normal', 'priority', 'urgent'] as const;
export type TaskImportance = (typeof taskImportances)[number];
/**
 * How much a task or event matters, independent of any deadline (deadlines
 * carry the time pressure; importance ranks items that share one):
 * - `recommended` (Recomandat): the least important — worth doing if someone
 *   is interested.
 * - `normal` (Necesar): the default — the task is needed; if you are
 *   available, accept.
 * - `priority` (Prioritar): prefer this over `normal` items when choosing
 *   what to take.
 * - `urgent` (Urgent): the extreme case — consider dropping less important
 *   work to finish this one. For events, admins use it at their discretion.
 *
 * Note: the internal value for the default level stays `normal` (legacy
 * spelling) so the DB column default remains valid across the rename.
 */

export const taskKinds = ['task', 'event'] as const;
export type TaskKind = (typeof taskKinds)[number];

/**
 * Task lifecycle (Robotyaga §5.1/D10): `stale` marks a task whose suggestion
 * was rejected — visible only to its suggester and receiver until it is
 * edited and resuggested (→ pending) or trashed. Not claimable/remindable.
 */
export const taskStatuses = ['idle', 'working', 'canceled', 'finished', 'stale'] as const;
export type TaskStatus = (typeof taskStatuses)[number];

export const taskRecurrences = ['none', 'weekly', 'monthly'] as const;
export type TaskRecurrence = (typeof taskRecurrences)[number];

export const projectStatuses = ['active', 'archived'] as const;
export type ProjectStatus = (typeof projectStatuses)[number];

/** Root levels (Robotyaga §5): what defines a task's permissions/visibility. */
export const taskRootKinds = ['global', 'department', 'project'] as const;
export type TaskRootKind = (typeof taskRootKinds)[number];

/** Scoped entity kinds for tags, notification overrides and chat links. */
export const scopeKinds = ['global', 'department', 'project'] as const;
export type ScopeKind = (typeof scopeKinds)[number];

/** Join eligibility of a project (Robotyaga §3/§7): global = anyone may
 * join, department = only members of its linked departments. */
export const projectScopes = ['global', 'department'] as const;
export type ProjectScope = (typeof projectScopes)[number];

/**
 * What a Telegram chat is bound to (Robotyaga §10): every chat links to
 * exactly one level and inherits that level's notification filter.
 * `linkId` carries the organisation/department/project id for the kind.
 */
export const chatLinkKinds = ['org', 'department', 'project'] as const;
export type ChatLinkKind = (typeof chatLinkKinds)[number];

/** Suggestion lifecycle (Robotyaga §5.1): pending → accepted | rejected(→stale). */
export const suggestionStatuses = ['pending', 'accepted', 'rejected'] as const;
export type SuggestionStatus = (typeof suggestionStatuses)[number];

/** Per-scope notification override (Robotyaga §9): notify-all or silence. */
export const overrideModes = ['all', 'none'] as const;
export type OverrideMode = (typeof overrideModes)[number];

/**
 * Top-level container (Robotyaga §1): one row per organisation; every org-owned
 * table carries `org_id` so multiple organisations can share an instance later.
 * Migration 0013 seeds the single org (id 1) before any backfill.
 */
export const organisations = sqliteTable('organisations', {
	id: integer('id').primaryKey({ autoIncrement: true }),
	name: text('name').notNull(),
	createdAt: text('created_at')
		.notNull()
		.$defaultFn(() => new Date().toISOString())
});

export const volunteers = sqliteTable(
	'volunteers',
	{
		// Stable internal account id, independent of any login provider.
		id: integer('id').primaryKey({ autoIncrement: true }),
		// Organisation that owns this membership (Robotyaga §1 scoping).
		orgId: integer('org_id')
			.notNull()
			.default(1)
			.references(() => organisations.id),
		// Telegram identity (nullable: a web-only account has no Telegram).
		telegramId: integer('telegram_id'),
		firstName: text('first_name'),
		lastName: text('last_name'),
		username: text('username'),
		email: text('email'),
		role: text('role', { enum: volunteerRoles }).notNull().default('member'),
		points: integer('points').notNull().default(0),
		active: integer('active', { mode: 'boolean' }).notNull().default(true),
		passwordHash: text('password_hash'),
		mustSetPassword: integer('must_set_password', { mode: 'boolean' }).notNull().default(false),
		// App-side default: SQLite forbids non-constant defaults in ALTER TABLE.
		createdAt: text('created_at')
			.notNull()
			.$defaultFn(() => new Date().toISOString())
	},
	(table) => [
		// One Telegram account may belong to each org, not globally once
		// multi-organisation data shares this table.
		uniqueIndex('volunteers_telegram_id_idx').on(table.orgId, table.telegramId),
		// Email stays globally unique: it is the web login identity.
		uniqueIndex('volunteers_email_idx').on(table.email)
	]
);

export const tasks = sqliteTable(
	'tasks',
	{
		id: integer('id').primaryKey({ autoIncrement: true }),
		// Organisation that owns the task (Robotyaga §1).
		orgId: integer('org_id')
			.notNull()
			.default(1)
			.references(() => organisations.id),
		// Root level (Robotyaga §5): permissions and visibility derive from
		// this pair. `rootId` is polymorphic (department or project id by
		// `rootKind`, NULL for global) and deliberately has no FK.
		rootKind: text('root_kind', { enum: taskRootKinds }).notNull().default('global'),
		rootId: integer('root_id'),
		// Author, separate from the root level (Robotyaga §5). Legacy rows are
		// backfilled to the owner by migration 0013.
		createdBy: integer('created_by').references(() => volunteers.id),
		// Project-root task visible organisation-wide while the project stays
		// its root (Robotyaga §5, last bullet).
		globalVisible: integer('global_visible', { mode: 'boolean' }).notNull().default(false),
		title: text('title').notNull(),
		description: text('description'),
		status: text('status', { enum: taskStatuses }).notNull().default('idle'),
		// Stored worth (base + bonus) while open; overwritten with the final
		// award (worth + early bonus) at finish.
		points: integer('points').notNull().default(1),
		// Deprecated single-assignee column, kept to avoid a table rebuild.
		// Assignment lives in task_assignees; new code must not write this.
		assigneeId: integer('assignee_id').references(() => volunteers.id),
		// Telegram chat where the task was created (nullable: web-created or
		// legacy tasks predate group tracking).
		groupChatId: integer('group_chat_id'),
		// Message in that chat the task originates from: the replied-to message
		// (used as description) or the creation command itself. Lets members
		// jump back to the surrounding discussion.
		sourceMessageId: integer('source_message_id'),
		// How much the task matters (see taskImportances); deadlines carry the
		// time pressure, importance ranks items that share one.
		importance: text('importance', { enum: taskImportances }).notNull().default('normal'),
		// 'task' = deliverable (deadline semantics), 'event' = appointment
		// (startDate is the scheduled time; no early bonus).
		kind: text('kind', { enum: taskKinds }).notNull().default('task'),
		startDate: text('start_date'),
		// Work-breakdown parent (one level max, enforced in the service layer).
		parentId: integer('parent_id').references((): AnySQLiteColumn => tasks.id),
		// Coordination scope (projects), independent of the task hierarchy.
		projectId: integer('project_id').references(() => projects.id),
		// null = uncapped/open.
		neededAssignees: integer('needed_assignees'),
		requiresApproval: integer('requires_approval', { mode: 'boolean' }).notNull().default(false),
		recurrence: text('recurrence', { enum: taskRecurrences }).notNull().default('none'),
		// Free-form tags, comma-separated.
		tags: text('tags'),
		// Deadline-reminder dedup marker (reminder job ships in Phase 2).
		remindedAt: text('reminded_at'),
		deadline: text('deadline'),
		startedAt: text('started_at'),
		finishedAt: text('finished_at'),
		// Soft-delete marker: the task sits in the trash (invisible everywhere)
		// until restored or purged by the scheduled job after TRASH_RETENTION_MS.
		deletedAt: text('deleted_at'),
		createdAt: text('created_at')
			.notNull()
			.default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`)
	},
	(table) => [
		index('tasks_status_idx').on(table.status),
		index('tasks_assignee_id_idx').on(table.assigneeId),
		index('tasks_group_chat_id_idx').on(table.groupChatId),
		index('tasks_parent_id_idx').on(table.parentId),
		index('tasks_project_id_idx').on(table.projectId),
		// The visibility query per org/root level.
		index('tasks_root_idx').on(table.orgId, table.rootKind, table.rootId)
	]
);

/** Multi-assignee join: who is responsible for a task. */
export const taskAssignees = sqliteTable(
	'task_assignees',
	{
		taskId: integer('task_id')
			.notNull()
			.references(() => tasks.id),
		volunteerId: integer('volunteer_id')
			.notNull()
			.references(() => volunteers.id)
	},
	(table) => [
		primaryKey({ columns: [table.taskId, table.volunteerId] }),
		index('task_assignees_volunteer_id_idx').on(table.volunteerId)
	]
);

/** Hand-raise pool for curated (requiresApproval) tasks. */
export const taskCandidates = sqliteTable(
	'task_candidates',
	{
		taskId: integer('task_id')
			.notNull()
			.references(() => tasks.id),
		volunteerId: integer('volunteer_id')
			.notNull()
			.references(() => volunteers.id),
		createdAt: text('created_at')
			.notNull()
			.$defaultFn(() => new Date().toISOString())
	},
	(table) => [
		primaryKey({ columns: [table.taskId, table.volunteerId] }),
		index('task_candidates_volunteer_id_idx').on(table.volunteerId)
	]
);

/** Blocked-by edges: `taskId` cannot (softly) start before `blockedById` closes. */
export const taskDeps = sqliteTable(
	'task_deps',
	{
		taskId: integer('task_id')
			.notNull()
			.references(() => tasks.id),
		blockedById: integer('blocked_by_id')
			.notNull()
			.references(() => tasks.id)
	},
	(table) => [
		primaryKey({ columns: [table.taskId, table.blockedById] }),
		index('task_deps_blocked_by_id_idx').on(table.blockedById)
	]
);

/** Audit trail of every point award (the "where did my points come from" log). */
export const pointsEvents = sqliteTable(
	'points_events',
	{
		id: integer('id').primaryKey({ autoIncrement: true }),
		orgId: integer('org_id')
			.notNull()
			.default(1)
			.references(() => organisations.id),
		volunteerId: integer('volunteer_id')
			.notNull()
			.references(() => volunteers.id),
		taskId: integer('task_id')
			.notNull()
			.references(() => tasks.id),
		amount: integer('amount').notNull(),
		reason: text('reason').notNull(),
		createdAt: text('created_at')
			.notNull()
			.$defaultFn(() => new Date().toISOString())
	},
	(table) => [index('points_events_volunteer_id_idx').on(table.volunteerId)]
);

/**
 * Coordination layer above tasks: no deliverable, no points — just a title,
 * a follower pool and a grouping scope for tasks (tasks.projectId).
 */
export const projects = sqliteTable('projects', {
	id: integer('id').primaryKey({ autoIncrement: true }),
	orgId: integer('org_id')
		.notNull()
		.default(1)
		.references(() => organisations.id),
	title: text('title').notNull(),
	description: text('description'),
	createdBy: integer('created_by').references(() => volunteers.id),
	// Join eligibility (Robotyaga §3/§7): 'global' = anyone may join,
	// 'department' = only members of its linked departments. Legacy
	// projects are seeded as 'global' (followers were free to follow).
	scope: text('scope', { enum: projectScopes }).notNull().default('global'),
	status: text('status', { enum: projectStatuses }).notNull().default('active'),
	createdAt: text('created_at')
		.notNull()
		.$defaultFn(() => new Date().toISOString())
});

export const projectFollowers = sqliteTable(
	'project_followers',
	{
		projectId: integer('project_id')
			.notNull()
			.references(() => projects.id),
		volunteerId: integer('volunteer_id')
			.notNull()
			.references(() => volunteers.id),
		createdAt: text('created_at')
			.notNull()
			.$defaultFn(() => new Date().toISOString())
	},
	(table) => [
		primaryKey({ columns: [table.projectId, table.volunteerId] }),
		index('project_followers_volunteer_id_idx').on(table.volunteerId)
	]
);

/**
 * Outbox for volunteer notifications (project activity). The bot's periodic
 * job drains pending rows into Telegram DMs; `sentAt` stays null until then.
 * The in-app log on the cont page reads the same rows.
 */
export const notifications = sqliteTable(
	'notifications',
	{
		id: integer('id').primaryKey({ autoIncrement: true }),
		orgId: integer('org_id')
			.notNull()
			.default(1)
			.references(() => organisations.id),
		volunteerId: integer('volunteer_id')
			.notNull()
			.references(() => volunteers.id),
		text: text('text').notNull(),
		sentAt: text('sent_at'),
		createdAt: text('created_at')
			.notNull()
			.$defaultFn(() => new Date().toISOString())
	},
	(table) => [index('notifications_volunteer_id_idx').on(table.volunteerId)]
);

export const sessions = sqliteTable(
	'sessions',
	{
		tokenHash: text('token_hash').primaryKey(),
		volunteerId: integer('volunteer_id')
			.notNull()
			.references(() => volunteers.id),
		createdAt: text('created_at')
			.notNull()
			.$defaultFn(() => new Date().toISOString()),
		expiresAt: text('expires_at').notNull()
	},
	(table) => [index('sessions_volunteer_id_idx').on(table.volunteerId)]
);

/**
 * One-time password-reset codes, delivered as Telegram DMs to the linked
 * account. One active row per volunteer — a new request replaces the code
 * (the previous one stops verifying).
 */
export const passwordResets = sqliteTable('password_resets', {
	volunteerId: integer('volunteer_id')
		.primaryKey()
		.references(() => volunteers.id),
	// sha256 of the 6-digit code, so a DB leak can't read off the code.
	codeHash: text('code_hash').notNull(),
	attempts: integer('attempts').notNull().default(0),
	expiresAt: text('expires_at').notNull(),
	createdAt: text('created_at')
		.notNull()
		.$defaultFn(() => new Date().toISOString())
});

export const notes = sqliteTable(
	'notes',
	{
		id: integer('id').primaryKey({ autoIncrement: true }),
		taskId: integer('task_id')
			.notNull()
			.references(() => tasks.id),
		authorId: integer('author_id').references(() => volunteers.id),
		text: text('text').notNull(),
		createdAt: text('created_at')
			.notNull()
			.default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`)
	},
	(table) => [index('notes_task_id_idx').on(table.taskId)]
);

/**
 * Registered Telegram groups. Each group can carry its own defaults
 * (department, tags, project) for future per-group task features.
 */
export const groups = sqliteTable(
	'groups',
	{
		id: integer('id').primaryKey({ autoIncrement: true }),
		orgId: integer('org_id')
			.notNull()
			.default(1)
			.references(() => organisations.id),
		chatId: integer('chat_id').notNull(),
		title: text('title'),
		department: text('department'),
		defaultTags: text('default_tags'),
		// Level binding (Robotyaga §10): org (implicit, link_id = org id) |
		// department | project. Polymorphic id, no FK.
		linkKind: text('link_kind', { enum: chatLinkKinds }).notNull().default('org'),
		linkId: integer('link_id').notNull().default(1),
		// Tasks created in this chat (via the bot) land in this project unless
		// the caller picked one explicitly.
		defaultProjectId: integer('default_project_id').references(() => projects.id),
		createdAt: text('created_at')
			.notNull()
			.$defaultFn(() => new Date().toISOString())
	},
	(table) => [uniqueIndex('groups_chat_id_idx').on(table.chatId)]
);

/**
 * Cached roster of people who interacted in a registered group. Status mirrors
 * Telegram's chat member status; `/sync` creates accounts from these rows.
 */
export const chatMembers = sqliteTable(
	'chat_members',
	{
		chatId: integer('chat_id').notNull(),
		userId: integer('user_id').notNull(),
		firstName: text('first_name'),
		lastName: text('last_name'),
		username: text('username'),
		status: text('status', {
			enum: ['creator', 'administrator', 'member', 'restricted', 'left', 'kicked']
		})
			.notNull()
			.default('member'),
		updatedAt: text('updated_at')
			.notNull()
			.$defaultFn(() => new Date().toISOString())
	},
	(table) => [
		primaryKey({ columns: [table.chatId, table.userId] }),
		index('chat_members_chat_id_idx').on(table.chatId)
	]
);

/**
 * Durable teams (Robotyaga §3/§6). Ships empty — the owner creates real
 * departments after cutover (decision D1). Settings columns arrive with §11.
 */
export const departments = sqliteTable(
	'departments',
	{
		id: integer('id').primaryKey({ autoIncrement: true }),
		orgId: integer('org_id')
			.notNull()
			.default(1)
			.references(() => organisations.id),
		name: text('name').notNull(),
		createdAt: text('created_at')
			.notNull()
			.$defaultFn(() => new Date().toISOString())
	},
	(table) => [uniqueIndex('departments_org_name_idx').on(table.orgId, table.name)]
);

/**
 * Membership (Robotyaga §3): plain membership for members; for
 * administrator-role members it also grants department administration.
 * Written by the owner and the department's own admins (decision D3).
 */
export const departmentMembers = sqliteTable(
	'department_members',
	{
		departmentId: integer('department_id')
			.notNull()
			.references(() => departments.id),
		memberId: integer('member_id')
			.notNull()
			.references(() => volunteers.id),
		createdAt: text('created_at')
			.notNull()
			.$defaultFn(() => new Date().toISOString())
	},
	(table) => [
		primaryKey({ columns: [table.departmentId, table.memberId] }),
		index('department_members_member_id_idx').on(table.memberId)
	]
);

/** Eligibility for department-specific projects (Robotyaga §3/§7). */
export const projectDepartments = sqliteTable(
	'project_departments',
	{
		projectId: integer('project_id')
			.notNull()
			.references(() => projects.id),
		departmentId: integer('department_id')
			.notNull()
			.references(() => departments.id)
	},
	(table) => [
		primaryKey({ columns: [table.projectId, table.departmentId] }),
		index('project_departments_department_id_idx').on(table.departmentId)
	]
);

/**
 * Project leads (Robotyaga §3): assigned by owner/administrators; control the
 * project's data, accept suggestions, assign project scopes. Seeded from
 * legacy `projects.created_by`.
 */
export const projectLeads = sqliteTable(
	'project_leads',
	{
		projectId: integer('project_id')
			.notNull()
			.references(() => projects.id),
		memberId: integer('member_id')
			.notNull()
			.references(() => volunteers.id),
		createdAt: text('created_at')
			.notNull()
			.$defaultFn(() => new Date().toISOString())
	},
	(table) => [
		primaryKey({ columns: [table.projectId, table.memberId] }),
		index('project_leads_member_id_idx').on(table.memberId)
	]
);

/**
 * Project membership (Robotyaga §7), self-service join (decision D15).
 * Replaces the notification-oriented `project_followers` once the membership
 * code switches over; legacy follows are copied at that point.
 */
export const projectMembers = sqliteTable(
	'project_members',
	{
		projectId: integer('project_id')
			.notNull()
			.references(() => projects.id),
		memberId: integer('member_id')
			.notNull()
			.references(() => volunteers.id),
		createdAt: text('created_at')
			.notNull()
			.$defaultFn(() => new Date().toISOString())
	},
	(table) => [
		primaryKey({ columns: [table.projectId, table.memberId] }),
		index('project_members_member_id_idx').on(table.memberId)
	]
);

/**
 * Taskmaster capability rows (Robotyaga §2.1/D5): holding ≥1 row makes a
 * member a taskmaster at that level; grants are per §4.2 (lead → own project,
 * admin → own depts/linked projects, owner/admin → global).
 */
export const taskmasterScopes = sqliteTable(
	'taskmaster_scopes',
	{
		memberId: integer('member_id')
			.notNull()
			.references(() => volunteers.id),
		scopeKind: text('scope_kind', { enum: taskRootKinds }).notNull(),
		// department/project id for the scoped kinds; 0 = global (sentinel —
		// NULL would defeat the composite PK, SQLite treats NULLs as distinct).
		scopeId: integer('scope_id').notNull(),
		createdAt: text('created_at')
			.notNull()
			.$defaultFn(() => new Date().toISOString())
	},
	(table) => [
		primaryKey({ columns: [table.memberId, table.scopeKind, table.scopeId] }),
		index('taskmaster_scopes_lookup_idx').on(table.scopeKind, table.scopeId)
	]
);

/**
 * Inter-admin task suggestion (Robotyaga §5.1): pending tasks are visible
 * only to suggester + receiver (decision D9); accept transfers the root and
 * publishes, reject marks the task `stale` (decision D10).
 */
export const taskSuggestions = sqliteTable(
	'task_suggestions',
	{
		id: integer('id').primaryKey({ autoIncrement: true }),
		taskId: integer('task_id')
			.notNull()
			.references(() => tasks.id),
		suggestedBy: integer('suggested_by')
			.notNull()
			.references(() => volunteers.id),
		// Receiving level: department admin or project lead accepts.
		targetKind: text('target_kind', { enum: taskRootKinds }).notNull(),
		targetId: integer('target_id'),
		status: text('status', { enum: suggestionStatuses }).notNull().default('pending'),
		decidedAt: text('decided_at'),
		createdAt: text('created_at')
			.notNull()
			.$defaultFn(() => new Date().toISOString())
	},
	(task) => [index('task_suggestions_task_idx').on(task.taskId)]
);

/**
 * Read-only sharing (Robotyaga §5.2): owner dept keeps the root; shared depts
 * see the task and may use it in blocking relations, never accept it.
 */
export const taskShares = sqliteTable(
	'task_shares',
	{
		taskId: integer('task_id')
			.notNull()
			.references(() => tasks.id),
		departmentId: integer('department_id')
			.notNull()
			.references(() => departments.id),
		createdAt: text('created_at')
			.notNull()
			.$defaultFn(() => new Date().toISOString()),
		// NULL = active share; set when the owning department revokes it.
		revokedAt: text('revoked_at')
	},
	(table) => [
		primaryKey({ columns: [table.taskId, table.departmentId] }),
		index('task_shares_department_idx').on(table.departmentId)
	]
);

/**
 * Tag registry (Robotyaga §8): free typing still works but lands here, so
 * tags can be scoped and subscribed. Governance (decision D17) is enforced in
 * the service layer; (org, kind, scopeId, name) is uniquely indexed, so a
 * scoped tag coexists with a global tag of the same name.
 */
export const tags = sqliteTable(
	'tags',
	{
		id: integer('id').primaryKey({ autoIncrement: true }),
		orgId: integer('org_id')
			.notNull()
			.default(1)
			.references(() => organisations.id),
		name: text('name').notNull(),
		scopeKind: text('scope_kind', { enum: scopeKinds }).notNull().default('global'),
		// department/project id for scoped kinds; 0 = global (sentinel so the
		// composite unique index actually dedupes — NULLs are distinct in
		// SQLite). Governance (decision D17) is enforced in the service layer.
		scopeId: integer('scope_id').notNull().default(0),
		createdAt: text('created_at')
			.notNull()
			.$defaultFn(() => new Date().toISOString())
	},
	(table) => [
		uniqueIndex('tags_scope_name_idx').on(table.orgId, table.scopeKind, table.scopeId, table.name),
		index('tags_name_idx').on(table.orgId, table.name)
	]
);

/**
 * Per-scope discovery overrides (Robotyaga §9): default is urgent-only;
 * 'all' = notify every importance in this scope, 'none' = silence it.
 * Following a tag is exactly an override at mode 'all' (decision D4), so
 * §8 and §9 share this one table. Conflict rule (visible wins) is evaluated
 * at delivery, not stored.
 */
export const notificationOverrides = sqliteTable(
	'notification_overrides',
	{
		memberId: integer('member_id')
			.notNull()
			.references(() => volunteers.id),
		scopeKind: text('scope_kind', { enum: ['department', 'project', 'tag'] }).notNull(),
		// Concrete department/project/tag id — never global (§9 overrides are
		// per real scope), so it can carry the PK's NOT NULL.
		scopeId: integer('scope_id').notNull(),
		mode: text('mode', { enum: overrideModes }).notNull(),
		createdAt: text('created_at')
			.notNull()
			.$defaultFn(() => new Date().toISOString())
	},
	(table) => [
		primaryKey({ columns: [table.memberId, table.scopeKind, table.scopeId] }),
		index('notification_overrides_lookup_idx').on(table.scopeKind, table.scopeId)
	]
);

export const tasksRelations = relations(tasks, ({ many, one }) => ({
	notes: many(notes),
	assignees: many(taskAssignees),
	parent: one(tasks, {
		fields: [tasks.parentId],
		references: [tasks.id],
		relationName: 'task_hierarchy'
	}),
	project: one(projects, {
		fields: [tasks.projectId],
		references: [projects.id]
	})
}));

export const taskAssigneesRelations = relations(taskAssignees, ({ one }) => ({
	task: one(tasks, {
		fields: [taskAssignees.taskId],
		references: [tasks.id]
	}),
	volunteer: one(volunteers, {
		fields: [taskAssignees.volunteerId],
		references: [volunteers.id]
	})
}));

export const notesRelations = relations(notes, ({ one }) => ({
	task: one(tasks, {
		fields: [notes.taskId],
		references: [tasks.id]
	})
}));

export const projectsRelations = relations(projects, ({ many }) => ({
	tasks: many(tasks),
	followers: many(projectFollowers)
}));
