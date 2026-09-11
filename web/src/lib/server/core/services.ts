import { and, desc, eq, sql } from 'drizzle-orm';
import type { Db } from '$lib/server/db';
import { notes, tasks, volunteers } from '$lib/server/db/schema';
import type { Note, Task, TaskStatus, TaskWithNotes } from '$lib/types';

export class ServiceError extends Error {
	constructor(
		public code: 'task_not_found' | 'task_not_idle' | 'task_not_working' | 'not_assignee',
		message: string
	) {
		super(message);
	}
}

function toDate(value: Date | string): Date {
	return value instanceof Date ? value : new Date(value);
}

function toNullableDate(value: Date | string | null): string | null {
	return value ? toDate(value).toISOString() : null;
}

function toTask(row: typeof tasks.$inferSelect): Task {
	return {
		id: row.id,
		title: row.title,
		status: row.status,
		points: row.points,
		assigneeId: row.assigneeId,
		deadline: toNullableDate(row.deadline),
		startedAt: toNullableDate(row.startedAt),
		finishedAt: toNullableDate(row.finishedAt),
		createdAt: toDate(row.createdAt).toISOString()
	};
}

function toNote(row: typeof notes.$inferSelect): Note {
	return {
		id: row.id,
		taskId: row.taskId,
		authorId: row.authorId,
		text: row.text,
		createdAt: toDate(row.createdAt).toISOString()
	};
}

export class TaskService {
	constructor(private db: Db) {}

	async createTask(title: string, points = 1): Promise<Task> {
		const [row] = await this.db.insert(tasks).values({ title, points }).returning();
		return toTask(row);
	}

	async listTasks(): Promise<Task[]> {
		const rows = await this.db.select().from(tasks).orderBy(tasks.id);
		return rows.map(toTask);
	}

	async getTask(id: number): Promise<TaskWithNotes | null> {
		const [row] = await this.db.select().from(tasks).where(eq(tasks.id, id));
		if (!row) return null;

		const noteRows = await this.db
			.select()
			.from(notes)
			.where(eq(notes.taskId, id))
			.orderBy(notes.id);

		return { ...toTask(row), notes: noteRows.map(toNote) };
	}

	async acceptTask(id: number, telegramId: number): Promise<Task> {
		const now = new Date();

		await this.db.insert(volunteers).values({ telegramId, points: 0 }).onConflictDoNothing();

		const updated = await this.db
			.update(tasks)
			.set({ status: 'working', assigneeId: telegramId, startedAt: now.toISOString() })
			.where(and(eq(tasks.id, id), eq(tasks.status, 'idle')))
			.returning();

		if (updated.length === 0) {
			const [existing] = await this.db.select().from(tasks).where(eq(tasks.id, id));
			if (!existing) throw new ServiceError('task_not_found', `Sarcina ${id} nu există`);
			throw new ServiceError('task_not_idle', `Sarcina ${id} nu mai este liberă`);
		}

		return toTask(updated[0]);
	}

	async finishTask(id: number, telegramId: number): Promise<Task> {
		const now = new Date();

		const result = await this.db.transaction(async (tx) => {
			const updated = await tx
				.update(tasks)
				.set({ status: 'finished', finishedAt: now.toISOString() })
				.where(and(eq(tasks.id, id), eq(tasks.status, 'working'), eq(tasks.assigneeId, telegramId)))
				.returning();

			if (updated.length === 0) return null;

			await tx
				.insert(volunteers)
				.values({ telegramId, points: 0 })
				.onConflictDoUpdate({
					target: volunteers.telegramId,
					set: { points: sql`${volunteers.points} + ${updated[0].points}` }
				});

			return updated[0];
		});

		if (!result) {
			const [existing] = await this.db.select().from(tasks).where(eq(tasks.id, id));
			if (!existing) throw new ServiceError('task_not_found', `Sarcina ${id} nu există`);
			if (existing.status !== 'working')
				throw new ServiceError('task_not_working', `Sarcina ${id} nu este în lucru`);
			throw new ServiceError('not_assignee', 'Sarcina nu este asignată ție');
		}

		return toTask(result);
	}

	async getPoints(telegramId: number): Promise<number> {
		const [row] = await this.db
			.select({ points: volunteers.points })
			.from(volunteers)
			.where(eq(volunteers.telegramId, telegramId));
		return row?.points ?? 0;
	}

	async addNote(taskId: number, authorId: number | null, text: string): Promise<Note> {
		const [task] = await this.db.select().from(tasks).where(eq(tasks.id, taskId));
		if (!task) throw new ServiceError('task_not_found', `Sarcina ${taskId} nu există`);

		const [row] = await this.db.insert(notes).values({ taskId, authorId, text }).returning();
		return toNote(row);
	}

	async listNotes(taskId: number): Promise<Note[]> {
		const rows = await this.db
			.select()
			.from(notes)
			.where(eq(notes.taskId, taskId))
			.orderBy(desc(notes.id));
		return rows.map(toNote);
	}

	async setStatus(id: number, status: TaskStatus): Promise<Task> {
		const [row] = await this.db.update(tasks).set({ status }).where(eq(tasks.id, id)).returning();
		if (!row) throw new ServiceError('task_not_found', `Sarcina ${id} nu există`);
		return toTask(row);
	}
}
