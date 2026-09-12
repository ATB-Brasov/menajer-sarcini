import { relations, sql } from 'drizzle-orm';
import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const volunteerRoles = ['owner', 'admin', 'volunteer'] as const;
export type VolunteerRole = (typeof volunteerRoles)[number];

export const volunteers = sqliteTable('volunteers', {
	telegramId: integer('telegram_id').primaryKey(),
	firstName: text('first_name'),
	lastName: text('last_name'),
	username: text('username'),
	role: text('role', { enum: volunteerRoles }).notNull().default('volunteer'),
	points: integer('points').notNull().default(0),
	// App-side default: SQLite forbids non-constant defaults in ALTER TABLE.
	createdAt: text('created_at')
		.notNull()
		.$defaultFn(() => new Date().toISOString())
});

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
		assigneeId: integer('assignee_id').references(() => volunteers.telegramId),
		deadline: text('deadline'),
		startedAt: text('started_at'),
		finishedAt: text('finished_at'),
		createdAt: text('created_at')
			.notNull()
			.default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`)
	},
	(table) => [
		index('tasks_status_idx').on(table.status),
		index('tasks_assignee_id_idx').on(table.assigneeId)
	]
);

export const sessions = sqliteTable(
	'sessions',
	{
		tokenHash: text('token_hash').primaryKey(),
		volunteerId: integer('volunteer_id')
			.notNull()
			.references(() => volunteers.telegramId),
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
		authorId: integer('author_id').references(() => volunteers.telegramId),
		text: text('text').notNull(),
		createdAt: text('created_at')
			.notNull()
			.default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`)
	},
	(table) => [index('notes_task_id_idx').on(table.taskId)]
);

export const tasksRelations = relations(tasks, ({ many, one }) => ({
	notes: many(notes),
	assignee: one(volunteers, {
		fields: [tasks.assigneeId],
		references: [volunteers.telegramId]
	})
}));

export const notesRelations = relations(notes, ({ one }) => ({
	task: one(tasks, {
		fields: [notes.taskId],
		references: [tasks.id]
	})
}));
