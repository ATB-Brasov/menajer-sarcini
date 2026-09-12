import { and, desc, eq, ne, sql } from 'drizzle-orm';
import type { Db } from '$lib/server/db';
import { notes, sessions, tasks, volunteers } from '$lib/server/db/schema';
import { generateSessionToken, hashSessionToken, SESSION_TTL_MS } from '$lib/server/session';
import type { Note, Task, TaskStatus, TaskWithNotes, Volunteer, VolunteerRole } from '$lib/types';
import { isAdmin as isAdminRole } from '$lib/types';

export class ServiceError extends Error {
	constructor(
		public code:
			| 'task_not_found'
			| 'task_not_idle'
			| 'task_not_working'
			| 'not_assignee'
			| 'forbidden'
			| 'volunteer_not_found'
			| 'invalid_role',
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
		description: row.description,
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

function toVolunteer(row: typeof volunteers.$inferSelect): Volunteer {
	return {
		telegramId: row.telegramId,
		firstName: row.firstName,
		lastName: row.lastName,
		username: row.username,
		role: row.role,
		points: row.points,
		createdAt: toDate(row.createdAt).toISOString()
	};
}

export class TaskService {
	constructor(private db: Db) {}

	// --- volunteers ---

	/** Inserts the volunteer if missing, refreshing profile fields otherwise. Never touches role or points. */
	async upsertVolunteer(profile: {
		telegramId: number;
		firstName?: string | null;
		lastName?: string | null;
		username?: string | null;
	}): Promise<Volunteer> {
		const values = {
			telegramId: profile.telegramId,
			firstName: profile.firstName ?? null,
			lastName: profile.lastName ?? null,
			username: profile.username ?? null
		};
		const [row] = await this.db
			.insert(volunteers)
			.values(values)
			.onConflictDoUpdate({
				target: volunteers.telegramId,
				set: {
					firstName: sql`coalesce(excluded.first_name, ${volunteers.firstName})`,
					lastName: sql`coalesce(excluded.last_name, ${volunteers.lastName})`,
					username: sql`coalesce(excluded.username, ${volunteers.username})`
				}
			})
			.returning();
		return toVolunteer(row);
	}

	/** Idempotent startup bootstrap: ensures the configured owner exists with the owner role. */
	async bootstrapOwner(telegramId: number): Promise<void> {
		await this.upsertVolunteer({ telegramId });
		await this.db
			.update(volunteers)
			.set({ role: 'owner' })
			.where(and(eq(volunteers.telegramId, telegramId), ne(volunteers.role, 'owner')));
	}

	async getVolunteer(telegramId: number): Promise<Volunteer | null> {
		const [row] = await this.db
			.select()
			.from(volunteers)
			.where(eq(volunteers.telegramId, telegramId));
		return row ? toVolunteer(row) : null;
	}

	async listVolunteers(): Promise<Volunteer[]> {
		const rows = await this.db.select().from(volunteers).orderBy(volunteers.telegramId);
		return rows.map(toVolunteer);
	}

	/**
	 * Role changes: owner may set anyone to anything; admins may only
	 * promote volunteers to admin or demote admins to volunteer, and can
	 * never touch owners (including themselves).
	 */
	async setRole(targetId: number, role: VolunteerRole, actorId: number): Promise<Volunteer> {
		const actor = await this.getVolunteer(actorId);
		if (!actor || !isAdminRole(actor.role))
			throw new ServiceError('forbidden', 'Doar administratorii pot schimba rolurile');

		if (actor.role !== 'owner') {
			const target = await this.getVolunteer(targetId);
			if (!target)
				throw new ServiceError('volunteer_not_found', `Voluntarul ${targetId} nu există`);
			if (target.role === 'owner')
				throw new ServiceError('forbidden', 'Un administrator nu poate modifica un proprietar');
			const legal =
				(target.role === 'volunteer' && role === 'admin') ||
				(target.role === 'admin' && role === 'volunteer');
			if (!legal)
				throw new ServiceError(
					'forbidden',
					'Administratorii pot doar promova sau retrograda voluntari'
				);
		}

		if (role !== 'owner') {
			const [remainingOwner] = await this.db
				.select({ count: sql<number>`count(*)` })
				.from(volunteers)
				.where(and(eq(volunteers.role, 'owner'), ne(volunteers.telegramId, targetId)));
			if (remainingOwner.count === 0)
				throw new ServiceError('forbidden', 'Nu poți retrograda ultimul proprietar');
		}

		const [row] = await this.db
			.update(volunteers)
			.set({ role })
			.where(eq(volunteers.telegramId, targetId))
			.returning();
		if (!row) throw new ServiceError('volunteer_not_found', `Voluntarul ${targetId} nu există`);
		return toVolunteer(row);
	}

	// --- tasks ---

	async createTask(
		title: string,
		points = 1,
		actorId?: number,
		description?: string | null
	): Promise<Task> {
		if (actorId !== undefined) {
			const actor = await this.getVolunteer(actorId);
			if (!actor || !isAdminRole(actor.role))
				throw new ServiceError('forbidden', 'Doar administratorii pot crea sarcini');
		}
		const [row] = await this.db.insert(tasks).values({ title, points, description }).returning();
		return toTask(row);
	}

	/** Admin-only edits of task fields (title, description, points, deadline). */
	async updateTask(
		id: number,
		actorId: number,
		patch: {
			title?: string;
			description?: string | null;
			points?: number;
			deadline?: string | null;
		}
	): Promise<Task> {
		const actor = await this.getVolunteer(actorId);
		if (!actor || !isAdminRole(actor.role))
			throw new ServiceError('forbidden', 'Doar administratorii pot modifica sarcini');

		const [row] = await this.db.update(tasks).set(patch).where(eq(tasks.id, id)).returning();
		if (!row) throw new ServiceError('task_not_found', `Sarcina ${id} nu există`);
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

	async setStatus(id: number, status: TaskStatus, actorId?: number): Promise<Task> {
		const [existing] = await this.db.select().from(tasks).where(eq(tasks.id, id));
		if (!existing) throw new ServiceError('task_not_found', `Sarcina ${id} nu există`);

		if (actorId !== undefined && status === 'canceled') {
			const actor = await this.getVolunteer(actorId);
			const canCancel = actor && (isAdminRole(actor.role) || existing.assigneeId === actorId);
			if (!canCancel)
				throw new ServiceError(
					'forbidden',
					'Doar administratorii sau responsabilul pot anula sarcina'
				);
		}

		const [row] = await this.db.update(tasks).set({ status }).where(eq(tasks.id, id)).returning();
		return toTask(row);
	}

	// --- sessions ---

	async createSession(
		volunteerId: number,
		ttlMs = SESSION_TTL_MS
	): Promise<{ token: string; expiresAt: string }> {
		const token = generateSessionToken();
		const expiresAt = new Date(Date.now() + ttlMs).toISOString();
		await this.db
			.insert(sessions)
			.values({ tokenHash: hashSessionToken(token), volunteerId, expiresAt });
		return { token, expiresAt };
	}

	/** Returns the volunteer for a valid, unexpired session token; null otherwise. */
	async resolveSession(token: string): Promise<Volunteer | null> {
		const tokenHash = hashSessionToken(token);
		const [row] = await this.db.select().from(sessions).where(eq(sessions.tokenHash, tokenHash));
		if (!row) return null;

		if (new Date(row.expiresAt).getTime() <= Date.now()) {
			await this.db.delete(sessions).where(eq(sessions.tokenHash, tokenHash));
			return null;
		}
		return this.getVolunteer(row.volunteerId);
	}

	async deleteSession(token: string): Promise<void> {
		await this.db.delete(sessions).where(eq(sessions.tokenHash, hashSessionToken(token)));
	}
}
