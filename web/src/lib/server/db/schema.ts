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

export const volunteerRoles = ['owner', 'admin', 'volunteer'] as const;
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

export const taskRecurrences = ['none', 'weekly', 'monthly'] as const;
export type TaskRecurrence = (typeof taskRecurrences)[number];

export const projectStatuses = ['active', 'archived'] as const;
export type ProjectStatus = (typeof projectStatuses)[number];

export const volunteers = sqliteTable(
	'volunteers',
	{
		// Stable internal account id, independent of any login provider.
		id: integer('id').primaryKey({ autoIncrement: true }),
		// Telegram identity (nullable: a web-only account has no Telegram).
		telegramId: integer('telegram_id'),
		firstName: text('first_name'),
		lastName: text('last_name'),
		username: text('username'),
		email: text('email'),
		role: text('role', { enum: volunteerRoles }).notNull().default('volunteer'),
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
		uniqueIndex('volunteers_telegram_id_idx').on(table.telegramId),
		uniqueIndex('volunteers_email_idx').on(table.email)
	]
);

export const tasks = sqliteTable(
	'tasks',
	{
		id: integer('id').primaryKey({ autoIncrement: true }),
		title: text('title').notNull(),
		description: text('description'),
		status: text('status', { enum: ['idle', 'working', 'canceled', 'finished'] })
			.notNull()
			.default('idle'),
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
		index('tasks_project_id_idx').on(table.projectId)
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
	title: text('title').notNull(),
	description: text('description'),
	createdBy: integer('created_by').references(() => volunteers.id),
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
		chatId: integer('chat_id').notNull(),
		title: text('title'),
		department: text('department'),
		defaultTags: text('default_tags'),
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
