import { randomBytes } from 'node:crypto';
import { and, desc, eq, ne, sql } from 'drizzle-orm';
import type { Db } from '$lib/server/db';
import {
	chatMembers,
	groups,
	notes,
	sessions,
	tasks,
	volunteers,
	type VolunteerRole
} from '$lib/server/db/schema';
import { generateSessionToken, hashSessionToken, SESSION_TTL_MS } from '$lib/server/session';
import { hashPassword, verifyPassword } from '$lib/server/password';
import type {
	ChatMemberProfile,
	DashboardSummary,
	Group,
	Note,
	Task,
	TaskListItem,
	TaskStatus,
	TaskWithNotes,
	Volunteer
} from '$lib/types';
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
			| 'invalid_role'
			| 'account_disabled'
			| 'invalid_credentials'
			| 'invalid_password'
			| 'email_taken'
			| 'already_linked'
			| 'group_not_found',
		message: string
	) {
		super(message);
	}
}

function toDate(value: Date | string): Date {
	return value instanceof Date ? value : new Date(value);
}

// A parseable scrypt hash that never matches: salt 16 B (24 b64) + key 32 B (44 b64).
const DUMMY_HASH = 'scrypt$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';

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
		groupChatId: row.groupChatId,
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
		id: row.id,
		telegramId: row.telegramId,
		firstName: row.firstName,
		lastName: row.lastName,
		username: row.username,
		email: row.email,
		role: row.role,
		points: row.points,
		active: row.active,
		mustSetPassword: row.mustSetPassword,
		hasPassword: row.passwordHash !== null,
		createdAt: toDate(row.createdAt).toISOString()
	};
}

function toGroup(row: typeof groups.$inferSelect): Group {
	return {
		id: row.id,
		chatId: row.chatId,
		title: row.title,
		department: row.department,
		defaultTags: row.defaultTags,
		createdAt: toDate(row.createdAt).toISOString()
	};
}

function toChatMember(row: typeof chatMembers.$inferSelect): ChatMemberProfile {
	return {
		chatId: row.chatId,
		userId: row.userId,
		firstName: row.firstName,
		lastName: row.lastName,
		username: row.username,
		status: row.status,
		updatedAt: toDate(row.updatedAt).toISOString()
	};
}

export class TaskService {
	constructor(private db: Db) {}

	// --- volunteers ---

	/** Inserts the volunteer if missing (keyed by Telegram id), refreshing names otherwise. */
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

	/**
	 * Telegram login path: finds the account by Telegram id, creating one on
	 * first contact (trust model). Rejects disabled accounts.
	 */
	async findOrCreateByTelegram(profile: {
		telegramId: number;
		firstName?: string | null;
		lastName?: string | null;
		username?: string | null;
	}): Promise<Volunteer> {
		const volunteer = await this.upsertVolunteer(profile);
		if (!volunteer.active)
			throw new ServiceError('account_disabled', 'Contul tău a fost dezactivat');
		return volunteer;
	}

	async getVolunteer(id: number): Promise<Volunteer | null> {
		const [row] = await this.db.select().from(volunteers).where(eq(volunteers.id, id));
		return row ? toVolunteer(row) : null;
	}

	async getVolunteerByTelegramId(telegramId: number): Promise<Volunteer | null> {
		const [row] = await this.db
			.select()
			.from(volunteers)
			.where(eq(volunteers.telegramId, telegramId));
		return row ? toVolunteer(row) : null;
	}

	/** Looks up an account by email or Telegram username (case-insensitive). */
	async getVolunteerByIdentifier(identifier: string): Promise<Volunteer | null> {
		const needle = sql`lower(${identifier})`;
		const [byEmail] = await this.db
			.select()
			.from(volunteers)
			.where(sql`lower(${volunteers.email}) = ${needle}`)
			.limit(1);
		if (byEmail) return toVolunteer(byEmail);
		const [byUsername] = await this.db
			.select()
			.from(volunteers)
			.where(sql`lower(${volunteers.username}) = ${needle}`)
			.limit(1);
		return byUsername ? toVolunteer(byUsername) : null;
	}

	async getVolunteerByEmail(email: string): Promise<Volunteer | null> {
		const [row] = await this.db
			.select()
			.from(volunteers)
			.where(sql`lower(${volunteers.email}) = lower(${email})`)
			.limit(1);
		return row ? toVolunteer(row) : null;
	}

	async listVolunteers(): Promise<Volunteer[]> {
		const rows = await this.db.select().from(volunteers).orderBy(volunteers.id);
		return rows.map(toVolunteer);
	}

	/** Idempotent startup bootstrap: ensures the configured owner exists with the owner role. */
	async bootstrapOwner(telegramId: number): Promise<void> {
		await this.upsertVolunteer({ telegramId });
		await this.db
			.update(volunteers)
			.set({ role: 'owner' })
			.where(and(eq(volunteers.telegramId, telegramId), ne(volunteers.role, 'owner')));
	}

	async setRole(targetId: number, role: VolunteerRole, actorId: number): Promise<Volunteer> {
		const actor = await this.getVolunteer(actorId);
		if (!actor || !isAdminRole(actor.role))
			throw new ServiceError('forbidden', 'Doar administratorii pot schimba rolurile');

		const target = await this.getVolunteer(targetId);
		if (!target) throw new ServiceError('volunteer_not_found', `Voluntarul ${targetId} nu există`);

		if (actor.role !== 'owner') {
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
				.where(and(eq(volunteers.role, 'owner'), ne(volunteers.id, targetId)));
			if (remainingOwner.count === 0)
				throw new ServiceError('forbidden', 'Nu poți retrograda ultimul proprietar');
		}

		const [row] = await this.db
			.update(volunteers)
			.set({ role })
			.where(eq(volunteers.id, targetId))
			.returning();
		return toVolunteer(row);
	}

	// --- accounts ---

	/**
	 * Admin-created account (WP-style): generates a temporary password the
	 * admin relays to the member. The member must change it on first login.
	 */
	async createAccount(input: {
		email: string;
		firstName?: string | null;
		lastName?: string | null;
		role?: VolunteerRole;
	}): Promise<{ volunteer: Volunteer; tempPassword: string }> {
		const email = input.email.trim().toLowerCase();
		if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
			throw new ServiceError('invalid_password', 'Adresă de email invalidă');
		if (await this.getVolunteerByEmail(email))
			throw new ServiceError('email_taken', 'Există deja un cont cu acest email');

		const tempPassword = randomBytes(6).toString('base64url').slice(0, 10);
		const [row] = await this.db
			.insert(volunteers)
			.values({
				email,
				firstName: input.firstName ?? null,
				lastName: input.lastName ?? null,
				passwordHash: await hashPassword(tempPassword),
				mustSetPassword: true,
				role: input.role ?? 'volunteer'
			})
			.returning();
		return { volunteer: toVolunteer(row), tempPassword };
	}

	/** Email/username + password login. */
	async verifyLogin(identifier: string, password: string): Promise<Volunteer> {
		const needle = sql`lower(${identifier.trim()})`;
		const [byEmail] = await this.db
			.select()
			.from(volunteers)
			.where(sql`lower(${volunteers.email}) = ${needle}`)
			.limit(1);
		const [byUsername] = byEmail
			? []
			: await this.db
					.select()
					.from(volunteers)
					.where(sql`lower(${volunteers.username}) = ${needle}`)
					.limit(1);
		const row = byEmail ?? byUsername;

		if (!row || !row.passwordHash) {
			// Burn comparable time so missing accounts are indistinguishable.
			await verifyPassword(password, DUMMY_HASH).catch(() => {});
			throw new ServiceError('invalid_credentials', 'Utilizator sau parolă incorecte');
		}
		if (!(await verifyPassword(password, row.passwordHash)))
			throw new ServiceError('invalid_credentials', 'Utilizator sau parolă incorecte');
		if (!row.active) throw new ServiceError('account_disabled', 'Contul tău a fost dezactivat');
		return toVolunteer(row);
	}

	/**
	 * Changes the password. The current password is required when one is set;
	 * accounts without a password (Telegram-only) can set one freely.
	 */
	async setPassword(
		volunteerId: number,
		newPassword: string,
		currentPassword?: string
	): Promise<void> {
		if (newPassword.length < 8)
			throw new ServiceError('invalid_password', 'Parola trebuie să aibă cel puțin 8 caractere');

		const [row] = await this.db.select().from(volunteers).where(eq(volunteers.id, volunteerId));
		if (!row) throw new ServiceError('volunteer_not_found', `Voluntarul ${volunteerId} nu există`);

		if (row.passwordHash) {
			if (!currentPassword || !(await verifyPassword(currentPassword, row.passwordHash)))
				throw new ServiceError('invalid_password', 'Parola curentă este incorectă');
		}

		await this.db
			.update(volunteers)
			.set({ passwordHash: await hashPassword(newPassword), mustSetPassword: false })
			.where(eq(volunteers.id, volunteerId));
	}

	/** Binds a (unclaimed) Telegram id to the authenticated account. */
	async linkTelegram(volunteerId: number, telegramId: number): Promise<Volunteer> {
		if (telegramId <= 0) throw new ServiceError('invalid_role', 'Identificator Telegram invalid');
		const existing = await this.getVolunteerByTelegramId(telegramId);
		if (existing && existing.id !== volunteerId)
			throw new ServiceError('already_linked', 'Acest cont Telegram este deja legat de alt cont');

		const [row] = await this.db
			.update(volunteers)
			.set({ telegramId })
			.where(eq(volunteers.id, volunteerId))
			.returning();
		return toVolunteer(row);
	}

	/** Enables/disables an account. Disabling also revokes the user's sessions. */
	async setActive(id: number, active: boolean, actorId: number): Promise<Volunteer> {
		const actor = await this.getVolunteer(actorId);
		if (!actor || !isAdminRole(actor.role))
			throw new ServiceError('forbidden', 'Doar administratorii pot modifica conturi');

		const target = await this.getVolunteer(id);
		if (!target) throw new ServiceError('volunteer_not_found', `Contul ${id} nu există`);

		if (actor.role !== 'owner' && target.role === 'owner')
			throw new ServiceError('forbidden', 'Un administrator nu poate modifica un proprietar');

		if (!active && target.role === 'owner') {
			const [remainingOwner] = await this.db
				.select({ count: sql<number>`count(*)` })
				.from(volunteers)
				.where(and(eq(volunteers.role, 'owner'), ne(volunteers.id, id)));
			if (remainingOwner.count === 0)
				throw new ServiceError('forbidden', 'Nu poți dezactiva ultimul proprietar');
		}

		const [row] = await this.db
			.update(volunteers)
			.set({ active })
			.where(eq(volunteers.id, id))
			.returning();

		if (!active) await this.db.delete(sessions).where(eq(sessions.volunteerId, id));
		return toVolunteer(row);
	}

	// --- tasks ---

	async createTask(
		title: string,
		points = 1,
		actorId?: number,
		description?: string | null,
		groupChatId?: number | null
	): Promise<Task> {
		if (actorId !== undefined) {
			const actor = await this.getVolunteer(actorId);
			if (!actor || !isAdminRole(actor.role))
				throw new ServiceError('forbidden', 'Doar administratorii pot crea sarcini');
		}
		const [row] = await this.db
			.insert(tasks)
			.values({ title, points, description, groupChatId: groupChatId ?? null })
			.returning();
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

	async listTasks(): Promise<TaskListItem[]> {
		const rows = await this.db
			.select({
				id: tasks.id,
				title: tasks.title,
				description: tasks.description,
				status: tasks.status,
				points: tasks.points,
				assigneeId: tasks.assigneeId,
				groupChatId: tasks.groupChatId,
				deadline: tasks.deadline,
				startedAt: tasks.startedAt,
				finishedAt: tasks.finishedAt,
				createdAt: tasks.createdAt,
				firstName: volunteers.firstName,
				lastName: volunteers.lastName,
				groupTitle: groups.title
			})
			.from(tasks)
			.leftJoin(volunteers, eq(tasks.assigneeId, volunteers.id))
			.leftJoin(groups, eq(tasks.groupChatId, groups.chatId))
			.orderBy(tasks.id);
		return rows.map((r) => ({
			id: r.id,
			title: r.title,
			description: r.description,
			status: r.status,
			points: r.points,
			assigneeId: r.assigneeId,
			groupChatId: r.groupChatId,
			deadline: r.deadline,
			startedAt: r.startedAt,
			finishedAt: r.finishedAt,
			createdAt: r.createdAt,
			assigneeName: [r.firstName, r.lastName].filter(Boolean).join(' ').trim() || null,
			groupTitle: r.groupTitle ?? null
		}));
	}

	/**
	 * All dashboard numbers from one pass over the task list, so no two UI
	 * numbers can drift apart. The ratio is personal (my finished / my total
	 * assigned tasks) since global numbers aren't meaningful to a volunteer.
	 */
	async getDashboardSummary(volunteerId: number): Promise<DashboardSummary> {
		const rows = await this.db
			.select({ status: tasks.status, assigneeId: tasks.assigneeId })
			.from(tasks);
		let finished = 0;
		let total = 0;
		let inProgress = 0;
		for (const row of rows) {
			if (row.assigneeId !== volunteerId) continue;
			if (row.status === 'canceled') continue;
			if (row.status === 'finished') finished++;
			if (row.status === 'working') inProgress++;
			total++;
		}
		return { finished, total, inProgress };
	}

	/** Client-side refresh payload: tasks + reconciled stats in one response. */
	async listTasksForVolunteer(volunteerId: number): Promise<{
		tasks: TaskListItem[];
		summary: DashboardSummary;
	}> {
		const tasks = await this.listTasks();
		const summary = await this.getDashboardSummary(volunteerId);
		return { tasks, summary };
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

	async acceptTask(id: number, volunteerId: number): Promise<Task> {
		const now = new Date();
		const updated = await this.db
			.update(tasks)
			.set({ status: 'working', assigneeId: volunteerId, startedAt: now.toISOString() })
			.where(and(eq(tasks.id, id), eq(tasks.status, 'idle')))
			.returning();

		if (updated.length === 0) {
			const [existing] = await this.db.select().from(tasks).where(eq(tasks.id, id));
			if (!existing) throw new ServiceError('task_not_found', `Sarcina ${id} nu există`);
			throw new ServiceError('task_not_idle', `Sarcina ${id} nu mai este liberă`);
		}

		return toTask(updated[0]);
	}

	async finishTask(id: number, volunteerId: number): Promise<Task> {
		const now = new Date();
		const result = await this.db.transaction(async (tx) => {
			const updated = await tx
				.update(tasks)
				.set({ status: 'finished', finishedAt: now.toISOString() })
				.where(
					and(eq(tasks.id, id), eq(tasks.status, 'working'), eq(tasks.assigneeId, volunteerId))
				)
				.returning();

			if (updated.length === 0) return null;

			await tx
				.update(volunteers)
				.set({ points: sql`${volunteers.points} + ${updated[0].points}` })
				.where(eq(volunteers.id, volunteerId));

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

	async getPoints(volunteerId: number): Promise<number> {
		const [row] = await this.db
			.select({ points: volunteers.points })
			.from(volunteers)
			.where(eq(volunteers.id, volunteerId));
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

	/** Returns the volunteer for a valid, unexpired session; null otherwise. */
	async resolveSession(token: string): Promise<Volunteer | null> {
		const tokenHash = hashSessionToken(token);
		const [row] = await this.db.select().from(sessions).where(eq(sessions.tokenHash, tokenHash));
		if (!row) return null;

		if (new Date(row.expiresAt).getTime() <= Date.now()) {
			await this.db.delete(sessions).where(eq(sessions.tokenHash, tokenHash));
			return null;
		}

		const volunteer = await this.getVolunteer(row.volunteerId);
		if (!volunteer || !volunteer.active) {
			await this.db.delete(sessions).where(eq(sessions.tokenHash, tokenHash));
			return null;
		}
		return volunteer;
	}

	async deleteSession(token: string): Promise<void> {
		await this.db.delete(sessions).where(eq(sessions.tokenHash, hashSessionToken(token)));
	}

	// --- groups & roster ---

	/** Registers (or updates) a Telegram group in the DB, keyed by chat id. */
	async registerGroup(input: { chatId: number; title?: string | null }): Promise<Group> {
		const [row] = await this.db
			.insert(groups)
			.values({ chatId: input.chatId, title: input.title ?? null })
			.onConflictDoUpdate({
				target: groups.chatId,
				set: { title: sql`coalesce(excluded.title, ${groups.title})` }
			})
			.returning();
		return toGroup(row);
	}

	async listGroups(): Promise<Group[]> {
		const rows = await this.db.select().from(groups).orderBy(groups.id);
		return rows.map(toGroup);
	}

	async getGroupByChatId(chatId: number): Promise<Group | null> {
		const [row] = await this.db.select().from(groups).where(eq(groups.chatId, chatId));
		return row ? toGroup(row) : null;
	}

	async getGroup(id: number): Promise<Group | null> {
		const [row] = await this.db.select().from(groups).where(eq(groups.id, id));
		return row ? toGroup(row) : null;
	}

	async updateGroup(
		id: number,
		patch: { department?: string | null; defaultTags?: string | null }
	): Promise<Group> {
		const [row] = await this.db
			.update(groups)
			.set({
				department: patch.department === undefined ? undefined : patch.department,
				defaultTags: patch.defaultTags === undefined ? undefined : patch.defaultTags
			})
			.where(eq(groups.id, id))
			.returning();
		if (!row) throw new ServiceError('group_not_found', `Grupul ${id} nu există`);
		return toGroup(row);
	}

	/** Keeps the roster of a group fresh from any Telegram interaction/event. */
	async upsertChatMember(input: {
		chatId: number;
		userId: number;
		firstName?: string | null;
		lastName?: string | null;
		username?: string | null;
		status?: string;
	}): Promise<void> {
		await this.db
			.insert(chatMembers)
			.values({
				chatId: input.chatId,
				userId: input.userId,
				firstName: input.firstName ?? null,
				lastName: input.lastName ?? null,
				username: input.username ?? null,
				status: (input.status ?? 'member') as typeof chatMembers.$inferSelect.status,
				updatedAt: new Date().toISOString()
			})
			.onConflictDoUpdate({
				target: [chatMembers.chatId, chatMembers.userId],
				set: {
					firstName: sql`coalesce(excluded.first_name, ${chatMembers.firstName})`,
					lastName: sql`coalesce(excluded.last_name, ${chatMembers.lastName})`,
					username: sql`coalesce(excluded.username, ${chatMembers.username})`,
					status: sql`excluded.status`,
					updatedAt: sql`excluded.updated_at`
				}
			});
	}

	async listChatMembers(chatId: number): Promise<ChatMemberProfile[]> {
		const rows = await this.db
			.select()
			.from(chatMembers)
			.where(eq(chatMembers.chatId, chatId))
			.orderBy(chatMembers.userId);
		return rows.map(toChatMember);
	}

	/**
	 * Creates volunteer accounts for a group's tracked members who lack one.
	 * Returns the counts so the caller can report them.
	 */
	async syncGroup(chatId: number): Promise<{ created: Volunteer[]; existing: Volunteer[] }> {
		const members = await this.listChatMembers(chatId);
		const activeStatuses = new Set(['member', 'administrator', 'creator', 'restricted']);

		const created: Volunteer[] = [];
		const existing: Volunteer[] = [];
		for (const member of members) {
			if (!activeStatuses.has(member.status)) continue;
			let volunteer = await this.getVolunteerByTelegramId(member.userId);
			if (!volunteer) {
				volunteer = await this.upsertVolunteer({
					telegramId: member.userId,
					firstName: member.firstName,
					lastName: member.lastName,
					username: member.username
				});
				created.push(volunteer);
			} else {
				existing.push(volunteer);
			}
		}
		return { created, existing };
	}
}
