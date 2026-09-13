import { relations, sql } from 'drizzle-orm';
import {
	index,
	integer,
	primaryKey,
	sqliteTable,
	text,
	uniqueIndex
} from 'drizzle-orm/sqlite-core';

export const volunteerRoles = ['owner', 'admin', 'volunteer'] as const;
export type VolunteerRole = (typeof volunteerRoles)[number];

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
		points: integer('points').notNull().default(1),
		assigneeId: integer('assignee_id').references(() => volunteers.id),
		// Telegram chat where the task was created (nullable: web-created or
		// legacy tasks predate group tracking).
		groupChatId: integer('group_chat_id'),
		deadline: text('deadline'),
		startedAt: text('started_at'),
		finishedAt: text('finished_at'),
		createdAt: text('created_at')
			.notNull()
			.default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`)
	},
	(table) => [
		index('tasks_status_idx').on(table.status),
		index('tasks_assignee_id_idx').on(table.assigneeId),
		index('tasks_group_chat_id_idx').on(table.groupChatId)
	]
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
 * (department, tags) for future per-group task features.
 */
export const groups = sqliteTable(
	'groups',
	{
		id: integer('id').primaryKey({ autoIncrement: true }),
		chatId: integer('chat_id').notNull(),
		title: text('title'),
		department: text('department'),
		defaultTags: text('default_tags'),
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
	assignee: one(volunteers, {
		fields: [tasks.assigneeId],
		references: [volunteers.id]
	})
}));

export const notesRelations = relations(notes, ({ one }) => ({
	task: one(tasks, {
		fields: [notes.taskId],
		references: [tasks.id]
	})
}));
