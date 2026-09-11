import { relations, sql } from 'drizzle-orm';
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const volunteers = sqliteTable('volunteers', {
	telegramId: integer('telegram_id').primaryKey(),
	points: integer('points').notNull().default(0)
});

export const tasks = sqliteTable('tasks', {
	id: integer('id').primaryKey({ autoIncrement: true }),
	title: text('title').notNull(),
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
});

export const notes = sqliteTable('notes', {
	id: integer('id').primaryKey({ autoIncrement: true }),
	taskId: integer('task_id')
		.notNull()
		.references(() => tasks.id),
	authorId: integer('author_id'),
	text: text('text').notNull(),
	createdAt: text('created_at')
		.notNull()
		.default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`)
});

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
