import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { and, desc, eq, inArray, isNotNull, isNull, ne, or, sql } from 'drizzle-orm';
import type { Db } from '$lib/server/db';
import {
	chatMembers,
	departmentMembers,
	departments,
	chats,
	notes,
	notificationOverrides,
	notifications,
	passwordResets,
	pointsEvents,
	projectDepartments,
	projectLeads,
	projectMembers,
	projects,
	sessions,
	taskAssignees,
	taskCandidates,
	taskDeps,
	taskmasterScopes,
	taskShares,
	taskSuggestions,
	tags,
	tasks,
	volunteers,
	type VolunteerRole
} from '$lib/server/db/schema';
import {
	canCreateAt,
	canCreateDepartment,
	canCreateProject,
	canDeleteDepartment,
	canDeleteTask,
	canEditDepartmentSettings,
	canEditProject,
	canEditTask,
	canJoinProject,
	canAcceptSuggestion,
	canAssignProjectLead,
	canCreateTag,
	canSuggestTask,
	canShareTask,
	isOwner,
	canWriteDepartmentMembership,
	type ActorContext,
	type ProjectRef,
	type TaskRef
} from './permissions';
import { generateSessionToken, hashSessionToken, SESSION_TTL_MS } from '$lib/server/session';
import { hashPassword, verifyPassword } from '$lib/server/password';
import { notifyGroup } from '$lib/server/group-notifier';
import type {
	AppNotification,
	ChatMemberProfile,
	DashboardSummary,
	Department,
	Group,
	Note,
	PointsEvent,
	Project,
	ProjectSummary,
	Task,
	TaskDetail,
	TaskKind,
	TaskRootKind,
	ChatLinkKind,
	TaskListItem,
	TaskStatus,
	TaskSuggestion,
	TaskShare,
	ProjectScope,
	TaskImportance,
	NotificationOverride,
	Tag,
	TagStats,
	TagScopeOption,
	Volunteer
} from '$lib/types';
import {
	EARLY_BONUS,
	TRASH_RETENTION_MS,
	IMPORTANCE_BASE,
	isAdmin as isAdminRole,
	volunteerName
} from '$lib/types';

/** The connection handle a `db.transaction(cb)` receives (database or nested tx). */
type DbTx = Parameters<Parameters<Db['transaction']>[0]>[0];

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
			| 'invalid_code'
			| 'email_taken'
			| 'already_linked'
			| 'group_not_found'
			| 'department_not_found'
			| 'department_in_use'
			| 'suggestion_exists'
			| 'suggestion_not_found'
			| 'invalid_target'
			| 'tag_exists'
			| 'project_not_found'
			| 'project_archived'
			| 'approval_required'
			| 'task_full'
			| 'not_curated'
			| 'not_candidate'
			| 'subtasks_open'
			| 'dependency_cycle'
			| 'subtask_depth'
			| 'invalid_points',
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

function parseTags(value: string | null): string[] {
	return value
		? value
				.split(',')
				.map((t) => t.trim())
				.filter(Boolean)
		: [];
}

function toTask(row: typeof tasks.$inferSelect): Task {
	return {
		id: row.id,
		title: row.title,
		description: row.description,
		status: row.status,
		points: row.points,
		importance: row.importance,
		kind: row.kind,
		startDate: toNullableDate(row.startDate),
		assigneeId: row.assigneeId,
		groupChatId: row.groupChatId,
		sourceMessageId: row.sourceMessageId,
		parentId: row.parentId,
		projectId: row.projectId,
		createdBy: row.createdBy,
		rootKind: row.rootKind,
		rootId: row.rootId,
		neededAssignees: row.neededAssignees,
		requiresApproval: row.requiresApproval,
		tags: parseTags(row.tags),
		deadline: toNullableDate(row.deadline),
		startedAt: toNullableDate(row.startedAt),
		finishedAt: toNullableDate(row.finishedAt),
		deletedAt: toNullableDate(row.deletedAt),
		createdAt: toDate(row.createdAt).toISOString()
	};
}

/** Deterministic worth: base(importance) + manual bonus. */
export function computeWorth(importance: TaskImportance, bonus: number): number {
	return IMPORTANCE_BASE[importance] + bonus;
}

/** Input for task creation/edition (admin-facing). */
export interface TaskInput {
	title: string;
	description?: string | null;
	groupChatId?: number | null;
	/** Telegram message id the task originates from (bot-created tasks). */
	sourceMessageId?: number | null;
	importance?: TaskImportance;
	kind?: TaskKind;
	startDate?: string | null;
	deadline?: string | null;
	parentId?: number | null;
	projectId?: number | null;
	/** Explicit department root (web picker, §5) — wins over parent/chat. */
	departmentId?: number | null;
	neededAssignees?: number | null;
	requiresApproval?: boolean;
	/** Admin bonus on top of the importance base; ≥ 0, any integer. */
	bonus?: number;
	tags?: string[] | null;
	/** Admin preassignment (also used for project preassign). */
	assigneeIds?: number[];
}

/** Patch for task edition — only provided keys change. */
export interface TaskPatch {
	title?: string;
	description?: string | null;
	importance?: TaskImportance;
	kind?: TaskKind;
	startDate?: string | null;
	deadline?: string | null;
	parentId?: number | null;
	neededAssignees?: number | null;
	requiresApproval?: boolean;
	bonus?: number;
	tags?: string[] | null;
	projectId?: number | null;
	assigneeIds?: number[];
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

function toGroup(row: typeof chats.$inferSelect): Group {
	return {
		id: row.id,
		chatId: row.chatId,
		title: row.title,
		department: row.department,
		defaultTags: row.defaultTags,
		linkKind: row.linkKind,
		linkId: row.linkId,
		defaultProjectId: row.defaultProjectId,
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

function toProject(row: typeof projects.$inferSelect): Project {
	return {
		id: row.id,
		title: row.title,
		description: row.description,
		createdBy: row.createdBy,
		status: row.status,
		scope: row.scope,
		createdAt: toDate(row.createdAt).toISOString()
	};
}

function toPointsEvent(row: typeof pointsEvents.$inferSelect): PointsEvent {
	return {
		id: row.id,
		volunteerId: row.volunteerId,
		taskId: row.taskId,
		amount: row.amount,
		reason: row.reason,
		createdAt: toDate(row.createdAt).toISOString()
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
				// Uniqueness is per organisation since Robotyaga scoping (§1).
				target: [volunteers.orgId, volunteers.telegramId],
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
				(target.role === 'member' && role === 'administrator') ||
				(target.role === 'administrator' && role === 'member');
			if (!legal)
				throw new ServiceError(
					'forbidden',
					'Administratorii pot doar promova sau retrograda membrii'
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
				role: input.role ?? 'member'
			})
			.returning();
		return { volunteer: toVolunteer(row), tempPassword };
	}

	/** Email/username + password login. */
	async verifyLogin(identifier: string, password: string): Promise<Volunteer> {
		const row = await this.findLoginRow(identifier);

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

	/** Case-insensitive email, then username lookup (the login needle). */
	private async findLoginRow(identifier: string) {
		// Telegram handles are stored without the '@', but users type them with
		// one (the placeholder even says @username) — strip any leading '@' so
		// both spellings match. Emails never start with '@', so this is safe.
		const needle = identifier.trim().replace(/^@+/, '').toLowerCase();
		const [byEmail] = await this.db
			.select()
			.from(volunteers)
			.where(sql`lower(${volunteers.email}) = ${needle}`)
			.limit(1);
		if (byEmail) return byEmail;
		const [byUsername] = await this.db
			.select()
			.from(volunteers)
			.where(sql`lower(${volunteers.username}) = ${needle}`)
			.limit(1);
		return byUsername ?? null;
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

	// --- password recovery (via the linked Telegram account) ---

	/** Reset codes live 15 minutes and tolerate 5 wrong guesses before dying. */
	private static RESET_TTL_MS = 15 * 60 * 1000;
	private static MAX_RESET_ATTEMPTS = 5;

	/**
	 * Creates (or replaces) the 6-digit reset code for the account. Returns the
	 * delivery target and the plaintext code for the caller to DM, or null for
	 * unknown/disabled accounts and accounts without a linked Telegram — the
	 * API answers generically either way, so nothing leaks.
	 */
	async requestPasswordReset(
		identifier: string
	): Promise<{ volunteerId: number; telegramId: number; code: string } | null> {
		const row = await this.findLoginRow(identifier);
		if (!row || !row.passwordHash || !row.active || !row.telegramId) return null;

		const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
		const values = {
			volunteerId: row.id,
			codeHash: createHash('sha256').update(code).digest('hex'),
			expiresAt: new Date(Date.now() + TaskService.RESET_TTL_MS).toISOString(),
			attempts: 0,
			createdAt: new Date().toISOString()
		};
		await this.db
			.insert(passwordResets)
			.values(values)
			.onConflictDoUpdate({
				target: passwordResets.volunteerId,
				set: {
					codeHash: values.codeHash,
					expiresAt: values.expiresAt,
					attempts: values.attempts,
					createdAt: values.createdAt
				}
			});
		return { volunteerId: row.id, telegramId: row.telegramId, code };
	}

	/**
	 * Verifies the reset code and sets the new password. All of the
	 * volunteer's sessions are revoked, so a stolen session dies with the
	 * reset; the code (and its guess counter) is consumed.
	 */
	async resetPassword(identifier: string, code: string, newPassword: string): Promise<void> {
		if (newPassword.length < 8)
			throw new ServiceError('invalid_password', 'Parola trebuie să aibă cel puțin 8 caractere');

		const row = await this.findLoginRow(identifier);
		const [reset] = row
			? await this.db.select().from(passwordResets).where(eq(passwordResets.volunteerId, row.id))
			: [];
		if (!row || !reset)
			throw new ServiceError('invalid_code', 'Cod incorect sau expirat. Cere altul.');

		if (Date.parse(reset.expiresAt) <= Date.now()) {
			await this.db.delete(passwordResets).where(eq(passwordResets.volunteerId, row.id));
			throw new ServiceError('invalid_code', 'Codul a expirat. Cere altul.');
		}
		if (reset.attempts >= TaskService.MAX_RESET_ATTEMPTS) {
			await this.db.delete(passwordResets).where(eq(passwordResets.volunteerId, row.id));
			throw new ServiceError('invalid_code', 'Prea multe încercări. Cere alt cod.');
		}

		// Constant-time compare of the sha256 digests (equal length by design).
		const provided = createHash('sha256').update(code.trim()).digest('hex');
		const matches =
			provided.length === reset.codeHash.length &&
			timingSafeEqual(Buffer.from(provided, 'hex'), Buffer.from(reset.codeHash, 'hex'));
		if (!matches) {
			await this.db
				.update(passwordResets)
				.set({ attempts: reset.attempts + 1 })
				.where(eq(passwordResets.volunteerId, row.id));
			throw new ServiceError('invalid_code', 'Cod incorect');
		}

		await this.db
			.update(volunteers)
			.set({ passwordHash: await hashPassword(newPassword), mustSetPassword: false })
			.where(eq(volunteers.id, row.id));
		await this.db.delete(sessions).where(eq(sessions.volunteerId, row.id));
		await this.db.delete(passwordResets).where(eq(passwordResets.volunteerId, row.id));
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

	/** Validates the admin bonus: any non-negative integer (the multiple-of-5
	 * constraint only ever applied to the predefined base points). */
	private assertBonus(bonus: number): void {
		if (!Number.isInteger(bonus) || bonus < 0)
			throw new ServiceError('invalid_points', 'Bonusul trebuie să fie un număr întreg minim 0');
	}

	/** Replaces the assignee set of a task (admin preassignment). */
	private async setAssignees(tx: Db, taskId: number, assigneeIds: number[]): Promise<void> {
		const unique = [...new Set(assigneeIds)];
		for (const id of unique) {
			const v = await this.getVolunteer(id);
			if (!v) throw new ServiceError('volunteer_not_found', `Voluntarul ${id} nu există`);
		}
		await tx.delete(taskAssignees).where(eq(taskAssignees.taskId, taskId));
		if (unique.length > 0)
			await tx.insert(taskAssignees).values(unique.map((volunteerId) => ({ taskId, volunteerId })));
	}

	/** kind='task' tasks start working on the first confirmed assignee. */
	private async maybeStartTask(tx: Db, taskId: number): Promise<void> {
		const [row] = await tx.select().from(tasks).where(eq(tasks.id, taskId));
		if (!row || row.kind !== 'task' || row.status !== 'idle') return;
		const [{ count }] = await tx
			.select({ count: sql<number>`count(*)` })
			.from(taskAssignees)
			.where(eq(taskAssignees.taskId, taskId));
		if (count > 0)
			await tx
				.update(tasks)
				.set({ status: 'working', startedAt: new Date().toISOString() })
				.where(and(eq(tasks.id, taskId), eq(tasks.status, 'idle')));
	}

	/** Rejects a parent that would break the one-level cap (see PLAN.md §2.5). */
	private async assertSubtaskDepth(taskId: number | null, parentId: number): Promise<void> {
		const [parent] = await this.db.select().from(tasks).where(eq(tasks.id, parentId));
		if (!parent) throw new ServiceError('task_not_found', `Sarcina părinte ${parentId} nu există`);
		if (parent.parentId !== null)
			throw new ServiceError('subtask_depth', 'Sarcinile pot avea un singur nivel de sub-sarcini');
		if (taskId !== null) {
			const [child] = await this.db
				.select({ id: tasks.id })
				.from(tasks)
				.where(and(eq(tasks.parentId, taskId), ne(tasks.id, parentId)))
				.limit(1);
			if (child)
				throw new ServiceError(
					'subtask_depth',
					'Sarcina are deja sub-sarcini și nu poate deveni ea însăși sub-sarcină'
				);
		}
	}

	// --- permission contexts (Robotyaga §4) ---

	/** Assembles the permission-engine context for one member. */
	async loadActorContext(volunteerId: number): Promise<ActorContext | null> {
		const v = await this.getVolunteer(volunteerId);
		if (!v) return null;
		const [depts, leads, scopes] = await Promise.all([
			this.db
				.select({ id: departmentMembers.departmentId })
				.from(departmentMembers)
				.where(eq(departmentMembers.memberId, volunteerId)),
			this.db
				.select({ id: projectLeads.projectId })
				.from(projectLeads)
				.where(eq(projectLeads.memberId, volunteerId)),
			this.db
				.select({ kind: taskmasterScopes.scopeKind, id: taskmasterScopes.scopeId })
				.from(taskmasterScopes)
				.where(eq(taskmasterScopes.memberId, volunteerId))
		]);
		return {
			id: v.id,
			role: v.role,
			departments: depts.map((d) => d.id),
			ledProjects: leads.map((l) => l.id),
			scopes: scopes.map((s) => ({ kind: s.kind, id: s.id }))
		};
	}

	/** Project as the permission layer sees it (linked departments). */
	async loadProjectRef(projectId: number): Promise<ProjectRef> {
		const links = await this.db
			.select({ d: projectDepartments.departmentId })
			.from(projectDepartments)
			.where(eq(projectDepartments.projectId, projectId));
		return { id: projectId, departmentIds: links.map((l) => l.d) };
	}

	/** Task root + project links, the two things an edit decision reads. */
	private async loadTaskTarget(row: typeof tasks.$inferSelect): Promise<{
		task: TaskRef;
		project?: ProjectRef;
	}> {
		const task: TaskRef = {
			rootKind: row.rootKind,
			rootId: row.rootId,
			createdBy: row.createdBy
		};
		const project =
			row.rootKind === 'project' && row.rootId !== null
				? await this.loadProjectRef(row.rootId)
				: undefined;
		return { task, project };
	}

	async createTask(input: TaskInput, actorId?: number): Promise<Task> {
		const bonus = input.bonus ?? 0;
		this.assertBonus(bonus);
		if (input.parentId != null) await this.assertSubtaskDepth(null, input.parentId);
		if (input.projectId != null) {
			const project = await this.getProject(input.projectId);
			if (!project) throw new ServiceError('project_not_found', 'Proiectul nu există');
		}

		// Tasks created in a registered group inherit its default tags and
		// default project unless the caller specified their own.
		let tags = input.tags;
		if ((tags === undefined || tags === null || tags.length === 0) && input.groupChatId != null) {
			const group = await this.getGroupByChatId(input.groupChatId);
			const defaults = group?.defaultTags ?? null;
			if (defaults)
				tags = defaults
					.split(',')
					.map((t) => t.trim())
					.filter(Boolean);
		}
		let projectId = input.projectId ?? null;
		if (projectId !== null && input.departmentId != null)
			throw new ServiceError('invalid_target', 'Alege un singur nivel: departament sau proiect');
		// Root resolution (Robotyaga §5): explicit project/department >
		// parent's root > the chat's level link (§10) > legacy default project.
		let rootKind: TaskRootKind = projectId !== null ? 'project' : 'global';
		let rootId: number | null = projectId;

		if (input.departmentId != null) {
			// Explicit department root (web picker): wins over inheritance.
			const [dept] = await this.db
				.select({ id: departments.id })
				.from(departments)
				.where(eq(departments.id, input.departmentId));
			if (!dept)
				throw new ServiceError(
					'department_not_found',
					`Departamentul ${input.departmentId} nu există`
				);
			rootKind = 'department';
			rootId = dept.id;
			projectId = null;
		} else if (projectId === null && input.parentId != null) {
			// Subtasks inherit the parent's root exactly — keeps the
			// root=project ⟺ projectId invariant intact for the breakdown.
			const [parent] = await this.db
				.select({ kind: tasks.rootKind, id: tasks.rootId, p: tasks.projectId })
				.from(tasks)
				.where(eq(tasks.id, input.parentId));
			if (parent) {
				rootKind = parent.kind;
				rootId = parent.id;
				projectId = parent.p;
			}
		} else if (projectId === null && input.groupChatId != null) {
			const group = await this.getGroupByChatId(input.groupChatId);
			if (group?.linkKind === 'department') {
				// A dept-bound chat roots its tasks there — exactly one root,
				// so no project default applies on top.
				rootKind = 'department';
				rootId = group.linkId;
			} else if (group?.linkKind === 'project') {
				// Project-bound chat: its project is the default. Archived
				// projects are skipped, not rejected — creation keeps working.
				const project = group.linkId ? await this.getProject(group.linkId) : null;
				if (project?.status === 'active') {
					projectId = project.id;
					rootKind = 'project';
					rootId = project.id;
				}
			} else if (group?.defaultProjectId != null) {
				const project = await this.getProject(group.defaultProjectId);
				if (project?.status === 'active') {
					projectId = group.defaultProjectId;
					rootKind = 'project';
					rootId = project.id;
				}
			}
		}

		// Permission gate (§4.3): create at the resolved root — administrators,
		// leads, linked admins, scope holders per the matrix (with the
		// unlinked-project transition). Members without scopes are refused.
		if (actorId !== undefined) {
			const actor = await this.loadActorContext(actorId);
			if (!actor) throw new ServiceError('forbidden', 'Contul nu există');
			const project =
				rootKind === 'project' && rootId !== null ? await this.loadProjectRef(rootId) : undefined;
			if (!canCreateAt(actor, { kind: rootKind, id: rootId }, project))
				throw new ServiceError('forbidden', 'Nu ai dreptul să creezi sarcini la acest nivel');
		}

		// D17: owner/admin task writes register their tag names globally.
		await this.ensureGlobalTags(tags ?? [], actorId);

		const points = computeWorth(input.importance ?? 'normal', bonus);
		const [row] = await this.db
			.insert(tasks)
			.values({
				title: input.title,
				description: input.description ?? null,
				groupChatId: input.groupChatId ?? null,
				sourceMessageId: input.sourceMessageId ?? null,
				importance: input.importance ?? 'normal',
				kind: input.kind ?? 'task',
				startDate: input.startDate ?? null,
				deadline: input.deadline ?? null,
				parentId: input.parentId ?? null,
				projectId: projectId,
				// Root level resolved above (explicit > parent > chat link);
				// author recorded from day one.
				rootKind: rootKind,
				rootId: rootId,
				createdBy: actorId ?? null,
				neededAssignees: input.neededAssignees ?? null,
				requiresApproval: input.requiresApproval ?? false,
				tags: tags?.length ? tags.join(',') : null,
				points
			})
			.returning();

		if (input.assigneeIds?.length) {
			await this.setAssignees(this.db, row.id, input.assigneeIds);
			await this.maybeStartTask(this.db, row.id);
		}

		const task = toTask(row);
		// Discovery stream (§9/D12): filter is applied per recipient inside.
		await this.notifyDiscovery(task, actorId);
		return task;
	}

	async updateTask(id: number, actorId: number, patch: TaskPatch): Promise<Task> {
		const [existing] = await this.db
			.select()
			.from(tasks)
			.where(and(eq(tasks.id, id), isNull(tasks.deletedAt)));
		if (!existing) throw new ServiceError('task_not_found', `Sarcina ${id} nu există`);

		// Permission gate (§4.3): owner, in-scope admins, leads, scoped authors.
		const actor = await this.loadActorContext(actorId);
		if (!actor) throw new ServiceError('forbidden', 'Contul nu există');
		const target = await this.loadTaskTarget(existing);
		if (!canEditTask(actor, target.task, target.project))
			throw new ServiceError('forbidden', 'Nu ai dreptul să editezi această sarcină');

		const bonus = patch.bonus ?? existing.points - IMPORTANCE_BASE[existing.importance];
		if (patch.bonus !== undefined) this.assertBonus(patch.bonus);
		const importance = patch.importance ?? existing.importance;

		if (patch.parentId !== undefined && patch.parentId !== null)
			await this.assertSubtaskDepth(id, patch.parentId);

		// D17: owner/admin tag edits register the names globally (idempotent).
		if (patch.tags !== undefined) await this.ensureGlobalTags(patch.tags ?? [], actorId);

		const [row] = await this.db
			.update(tasks)
			.set({
				title: patch.title,
				description: patch.description,
				importance,
				kind: patch.kind,
				startDate: patch.startDate,
				deadline: patch.deadline,
				parentId: patch.parentId,
				projectId: patch.projectId,
				// Root level tracks the project scope (transition invariant of
				// Robotyaga §5: root=project ⟺ projectId set; global otherwise).
				rootKind:
					patch.projectId === undefined
						? undefined
						: patch.projectId !== null
							? 'project'
							: 'global',
				rootId: patch.projectId === undefined ? undefined : patch.projectId,
				neededAssignees: patch.neededAssignees,
				requiresApproval: patch.requiresApproval,
				tags:
					patch.tags === undefined
						? undefined
						: patch.tags && patch.tags.length > 0
							? patch.tags.join(',')
							: null,
				// Worth is always base(importance) + bonus; never a hierarchy term.
				points: computeWorth(importance, bonus)
			})
			.where(eq(tasks.id, id))
			.returning();

		if (patch.assigneeIds !== undefined) {
			await this.setAssignees(this.db, id, patch.assigneeIds);
			await this.maybeStartTask(this.db, id);
		}
		return toTask(row);
	}

	/** Assembles list items (assignees, blockers, progress) around raw task rows. */
	private async assembleListItems(rows: (typeof tasks.$inferSelect)[]): Promise<TaskListItem[]> {
		if (rows.length === 0) return [];
		const ids = rows.map((r) => r.id);

		const [
			assigneeRows,
			depRows,
			candidateRows,
			groupRows,
			projectRows,
			allRows,
			flowRows,
			shareRows
		] = await Promise.all([
			this.db
				.select({
					taskId: taskAssignees.taskId,
					volunteerId: taskAssignees.volunteerId,
					firstName: volunteers.firstName,
					lastName: volunteers.lastName
				})
				.from(taskAssignees)
				.innerJoin(volunteers, eq(taskAssignees.volunteerId, volunteers.id))
				.where(inArray(taskAssignees.taskId, ids)),
			this.db
				.select({
					taskId: taskDeps.taskId,
					id: tasks.id,
					title: tasks.title,
					status: tasks.status
				})
				.from(taskDeps)
				.innerJoin(tasks, eq(taskDeps.blockedById, tasks.id))
				.where(and(inArray(taskDeps.taskId, ids), isNull(tasks.deletedAt))),
			this.db
				.select({ taskId: taskCandidates.taskId, count: sql<number>`count(*)` })
				.from(taskCandidates)
				.where(inArray(taskCandidates.taskId, ids))
				.groupBy(taskCandidates.taskId),
			this.db.select({ chatId: chats.chatId, title: chats.title }).from(chats),
			this.db.select({ id: projects.id, title: projects.title }).from(projects),
			this.db
				.select({
					id: tasks.id,
					parentId: tasks.parentId,
					status: tasks.status,
					title: tasks.title
				})
				.from(tasks),
			// allRows powers subtask progress + parent titles; the parent of a
			// listed task may fall outside `ids` (e.g. getTask's single row).
			this.db
				.select({ taskId: taskSuggestions.taskId })
				.from(taskSuggestions)
				.where(
					and(
						inArray(taskSuggestions.taskId, ids),
						inArray(taskSuggestions.status, ['pending', 'rejected'])
					)
				),
			this.db
				.select({ taskId: taskShares.taskId })
				.from(taskShares)
				.where(and(inArray(taskShares.taskId, ids), isNull(taskShares.revokedAt)))
		]);

		const flowIds = new Set(flowRows.map((f) => f.taskId));
		const sharedIds = new Set(shareRows.map((s) => s.taskId));

		const nameById = new Map(
			assigneeRows.map((r) => [
				r.volunteerId,
				[r.firstName, r.lastName].filter(Boolean).join(' ').trim() || `#${r.volunteerId}`
			])
		);
		const groupTitleByChatId = new Map(groupRows.map((g) => [g.chatId, g.title]));
		const projectTitleById = new Map(projectRows.map((p) => [p.id, p.title]));
		const candidatesByTask = new Map(candidateRows.map((c) => [c.taskId, c.count]));
		const subtaskStats = new Map<number, { total: number; open: number }>();
		for (const r of allRows) {
			if (r.parentId === null) continue;
			const stat = subtaskStats.get(r.parentId) ?? { total: 0, open: 0 };
			stat.total++;
			if (r.status !== 'finished' && r.status !== 'canceled') stat.open++;
			subtaskStats.set(r.parentId, stat);
		}

		return rows.map((row) => {
			const taskAssigneeRows = assigneeRows.filter((a) => a.taskId === row.id);
			const blockers = depRows
				.filter((d) => d.taskId === row.id && d.status !== 'finished' && d.status !== 'canceled')
				.map((d) => ({ id: d.id, title: d.title, status: d.status }));
			const parent = row.parentId === null ? null : allRows.find((r) => r.id === row.parentId);
			return {
				...toTask(row),
				assigneeIds: taskAssigneeRows.map((a) => a.volunteerId),
				assigneeNames: taskAssigneeRows.map(
					(a) => nameById.get(a.volunteerId) ?? `#${a.volunteerId}`
				),
				candidateCount: candidatesByTask.get(row.id) ?? 0,
				inFlow: flowIds.has(row.id),
				shared: sharedIds.has(row.id),
				subtaskTotal: subtaskStats.get(row.id)?.total ?? 0,
				subtaskOpen: subtaskStats.get(row.id)?.open ?? 0,
				blockedBy: blockers,
				groupTitle: row.groupChatId ? (groupTitleByChatId.get(row.groupChatId) ?? null) : null,
				parentTitle: parent?.title ?? null,
				projectTitle: row.projectId ? (projectTitleById.get(row.projectId) ?? null) : null
			};
		});
	}

	/**
	 * §5/§6 discovery filter: root-level visibility plus owner supremacy and
	 * the safety net (decided in the visibility slice) — everyone always
	 * sees their own work: authored tasks, led projects, current assignments,
	 * and project tasks marked global. Administrators see their departments,
	 * linked projects — and, transitionally, projects with no links yet.
	 */
	private visibilityFilter(v: ActorContext): ReturnType<typeof sql> {
		const me = v.id;
		const isOwnerV = v.role === 'owner' ? 1 : 0;
		const isAdminV = v.role === 'administrator' ? 1 : 0;

		// Layer 1 — suggestion control (§5.1/D9): a task with an active
		// (pending/rejected) suggestion is visible ONLY to its suggester and
		// the receiving admin/lead — even the owner, who counts as receiver
		// of everything (matrix §4.3) but not as an automatic viewer here.
		const suggestionScope = sql`(NOT EXISTS (
				SELECT 1 FROM task_suggestions s
				WHERE s.task_id = ${tasks.id} AND s.status IN ('pending','rejected'))
			OR EXISTS (
				SELECT 1 FROM task_suggestions s2
				WHERE s2.task_id = ${tasks.id} AND s2.status IN ('pending','rejected')
					AND (s2.suggested_by = ${me}
						OR ${isOwnerV} = 1
						OR (s2.target_kind = 'department' AND ${isAdminV} = 1 AND EXISTS (
							SELECT 1 FROM department_members dm
							WHERE dm.department_id = s2.target_id AND dm.member_id = ${me}))
						OR (s2.target_kind = 'project' AND EXISTS (
							SELECT 1 FROM project_leads pl
							WHERE pl.project_id = s2.target_id AND pl.member_id = ${me})))))`;

		// Layer 2 — root scope + own-work safety net + §5.2 shares.
		if (v.role === 'owner') return suggestionScope; // owner sees all except others' in-flight suggestions
		return sql`(${suggestionScope} AND (${tasks.rootKind} = 'global'
			OR ${tasks.globalVisible} = 1
			OR EXISTS (SELECT 1 FROM task_shares sh
				WHERE sh.task_id = ${tasks.id} AND sh.revoked_at IS NULL
					AND sh.department_id IN (
						SELECT dm3.department_id FROM department_members dm3
						WHERE dm3.member_id = ${me}))
			OR (${tasks.rootKind} = 'project' AND (
				EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = ${tasks.rootId} AND pm.member_id = ${me})
				OR EXISTS (SELECT 1 FROM project_leads pl WHERE pl.project_id = ${tasks.rootId} AND pl.member_id = ${me})
				OR (${isAdminV} = 1 AND (
					EXISTS (SELECT 1 FROM project_departments pd
						JOIN department_members dm ON dm.department_id = pd.department_id
						WHERE pd.project_id = ${tasks.rootId} AND dm.member_id = ${me})
					OR NOT EXISTS (SELECT 1 FROM project_departments pd2 WHERE pd2.project_id = ${tasks.rootId})
				))
			))
			OR (${tasks.rootKind} = 'department'
				AND EXISTS (SELECT 1 FROM department_members dm2
					WHERE dm2.department_id = ${tasks.rootId} AND dm2.member_id = ${me}))
			OR ${tasks.createdBy} = ${me}
			OR EXISTS (SELECT 1 FROM task_assignees ta
				WHERE ta.task_id = ${tasks.id} AND ta.volunteer_id = ${me})))`;
	}

	async listTasks(viewer?: ActorContext): Promise<TaskListItem[]> {
		const visible = viewer ? this.visibilityFilter(viewer) : undefined;
		const rows = await this.db
			.select()
			.from(tasks)
			.where(and(isNull(tasks.deletedAt), visible))
			.orderBy(tasks.id);
		return this.assembleListItems(rows);
	}

	/**
	 * All dashboard numbers from one pass over the task list, so no two UI
	 * numbers can drift apart. The ratio is personal (my finished / my total
	 * assigned tasks) since global numbers aren't meaningful to a volunteer.
	 */
	async getDashboardSummary(volunteerId: number): Promise<DashboardSummary> {
		const rows = await this.db
			.select({ status: tasks.status })
			.from(tasks)
			.innerJoin(taskAssignees, eq(taskAssignees.taskId, tasks.id))
			.where(and(eq(taskAssignees.volunteerId, volunteerId), isNull(tasks.deletedAt)));
		let finished = 0;
		let total = 0;
		let inProgress = 0;
		for (const row of rows) {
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
		const context = await this.loadActorContext(volunteerId);
		const tasks = await this.listTasks(context ?? undefined);
		const summary = await this.getDashboardSummary(volunteerId);
		return { tasks, summary };
	}

	async getTask(id: number, viewer?: ActorContext): Promise<TaskDetail | null> {
		const visible = viewer ? this.visibilityFilter(viewer) : undefined;
		const [row] = await this.db
			.select()
			.from(tasks)
			.where(and(eq(tasks.id, id), isNull(tasks.deletedAt), visible));
		if (!row) return null;

		const [noteRows, items, activeSuggestion, shares] = await Promise.all([
			this.db.select().from(notes).where(eq(notes.taskId, id)).orderBy(notes.id),
			this.assembleListItems([row]),
			this.db
				.select()
				.from(taskSuggestions)
				.where(
					and(
						eq(taskSuggestions.taskId, id),
						inArray(taskSuggestions.status, ['pending', 'rejected'])
					)
				)
				.orderBy(desc(taskSuggestions.id))
				.limit(1),
			this.taskShares(id)
		]);

		const subtaskRows = await this.db
			.select()
			.from(tasks)
			.where(and(eq(tasks.parentId, id), isNull(tasks.deletedAt)))
			.orderBy(tasks.id);

		return {
			...items[0],
			notes: noteRows.map(toNote),
			subtasks: subtaskRows.map(toTask),
			suggestion: activeSuggestion[0] ? await this.suggestionView(activeSuggestion[0]) : null,
			shares
		};
	}

	/** True while a task sits in the suggestion flow awaiting its receiver. */
	private async hasPendingSuggestion(taskId: number): Promise<boolean> {
		const [row] = await this.db
			.select({ id: taskSuggestions.id })
			.from(taskSuggestions)
			.where(and(eq(taskSuggestions.taskId, taskId), eq(taskSuggestions.status, 'pending')));
		return row !== undefined;
	}

	/** Claiming an open task: direct assignment unless capacity/curation says otherwise. */
	async claimTask(id: number, volunteerId: number): Promise<Task> {
		// Discovery → acceptance (§5): a member can only claim what they can see.
		const viewer = await this.loadActorContext(volunteerId);
		if (viewer) {
			const [seen] = await this.db
				.select({ id: tasks.id, rootKind: tasks.rootKind, rootId: tasks.rootId })
				.from(tasks)
				.where(and(eq(tasks.id, id), isNull(tasks.deletedAt), this.visibilityFilter(viewer)));
			if (!seen) throw new ServiceError('task_not_found', `Sarcina ${id} nu există`);
			// §5.2: shared tasks are accepted only by the owning department.
			this.assertCanAcceptShared(viewer, seen, await this.hasActiveShare(id));
		}
		// Unpublished tasks are not claimable by anyone (§5.1 step 2).
		if (await this.hasPendingSuggestion(id))
			throw new ServiceError('task_not_idle', 'Sarcina e în așteptarea deciziei unei sugestii');

		const result = await this.db.transaction(async (tx) => {
			const [task] = await tx
				.select()
				.from(tasks)
				.where(and(eq(tasks.id, id), isNull(tasks.deletedAt)));
			if (!task) throw new ServiceError('task_not_found', `Sarcina ${id} nu există`);
			if (task.status === 'finished' || task.status === 'canceled' || task.status === 'stale')
				throw new ServiceError('task_not_idle', `Sarcina ${id} nu mai este activă`);
			if (task.requiresApproval)
				throw new ServiceError(
					'approval_required',
					'Această sarcină necesită aprobarea unui administrator (folosește «Mă ofer»)'
				);

			const [{ count }] = await tx
				.select({ count: sql<number>`count(*)` })
				.from(taskAssignees)
				.where(eq(taskAssignees.taskId, id));
			if (task.neededAssignees !== null && count >= task.neededAssignees)
				throw new ServiceError('task_full', 'Sarcina are deja toți responsabilii ocupați');

			await tx.insert(taskAssignees).values({ taskId: id, volunteerId }).onConflictDoNothing();
			await tx
				.delete(taskCandidates)
				.where(and(eq(taskCandidates.taskId, id), eq(taskCandidates.volunteerId, volunteerId)));

			// Deliverables start working on the first confirmed assignee; events
			// wait for their scheduled start (see PLAN.md §2.2).
			if (task.kind === 'task' && task.status === 'idle')
				await tx
					.update(tasks)
					.set({ status: 'working', startedAt: new Date().toISOString() })
					.where(eq(tasks.id, id));

			const [updated] = await tx.select().from(tasks).where(eq(tasks.id, id));
			return { task: toTask(updated), notify: updated.projectId !== null };
		});

		// Notifications write through this.db, outside the closed transaction.
		if (result.notify) await this.notifyProjectTaskAssigned(result.task, volunteerId);
		return result.task;
	}

	/** Raises a hand on a curated task (admin picks from the pool later). */
	async raiseHand(id: number, volunteerId: number): Promise<void> {
		// Offering is an acceptance step (§5): only visible curated tasks.
		const viewer = await this.loadActorContext(volunteerId);
		const [task] = await this.db
			.select()
			.from(tasks)
			.where(
				and(
					eq(tasks.id, id),
					isNull(tasks.deletedAt),
					viewer ? this.visibilityFilter(viewer) : undefined
				)
			);
		if (!task) throw new ServiceError('task_not_found', `Sarcina ${id} nu există`);
		if (task.status === 'finished' || task.status === 'canceled')
			throw new ServiceError('task_not_idle', `Sarcina ${id} nu mai este activă`);
		if (!task.requiresApproval)
			throw new ServiceError(
				'not_curated',
				'Această sarcină nu necesită aprobare — poți lua-o direct'
			);
		// Unpublished tasks take no offers either (§5.1 step 2).
		if (await this.hasPendingSuggestion(id))
			throw new ServiceError('task_not_idle', 'Sarcina e în așteptarea deciziei unei sugestii');
		// §5.2: shared tasks are offered into only by the owning department.
		if (viewer) this.assertCanAcceptShared(viewer, task, await this.hasActiveShare(id));

		await this.db.insert(taskCandidates).values({ taskId: id, volunteerId }).onConflictDoNothing();
	}

	/** Admin moves a candidate into the assignee set. */
	async promoteCandidate(id: number, volunteerId: number, actorId: number): Promise<Task> {
		const actor = await this.getVolunteer(actorId);
		if (!actor || !isAdminRole(actor.role))
			throw new ServiceError('forbidden', 'Doar administratorii pot aproba voluntari');

		const result = await this.db.transaction(async (tx) => {
			const [task] = await tx
				.select()
				.from(tasks)
				.where(and(eq(tasks.id, id), isNull(tasks.deletedAt)));
			if (!task) throw new ServiceError('task_not_found', `Sarcina ${id} nu există`);

			const [candidate] = await tx
				.select()
				.from(taskCandidates)
				.where(and(eq(taskCandidates.taskId, id), eq(taskCandidates.volunteerId, volunteerId)));
			if (!candidate)
				throw new ServiceError('not_candidate', 'Voluntarul nu este în lista de interesați');

			const [{ count }] = await tx
				.select({ count: sql<number>`count(*)` })
				.from(taskAssignees)
				.where(eq(taskAssignees.taskId, id));
			if (task.neededAssignees !== null && count >= task.neededAssignees)
				throw new ServiceError('task_full', 'Sarcina are deja toți responsabilii ocupați');

			await tx.insert(taskAssignees).values({ taskId: id, volunteerId }).onConflictDoNothing();
			await tx
				.delete(taskCandidates)
				.where(and(eq(taskCandidates.taskId, id), eq(taskCandidates.volunteerId, volunteerId)));

			if (task.kind === 'task' && task.status === 'idle')
				await tx
					.update(tasks)
					.set({ status: 'working', startedAt: new Date().toISOString() })
					.where(eq(tasks.id, id));

			const [updated] = await tx.select().from(tasks).where(eq(tasks.id, id));
			return { task: toTask(updated), notify: updated.projectId !== null };
		});

		if (result.notify) await this.notifyProjectTaskAssigned(result.task, volunteerId, actorId);
		return result.task;
	}

	/** Lists the hand-raise pool of a task (admin view). */
	async listCandidates(id: number): Promise<Volunteer[]> {
		const rows = await this.db
			.select({ volunteer: volunteers })
			.from(taskCandidates)
			.innerJoin(volunteers, eq(taskCandidates.volunteerId, volunteers.id))
			.where(eq(taskCandidates.taskId, id))
			.orderBy(taskCandidates.createdAt);
		return rows.map((r) => toVolunteer(r.volunteer));
	}

	/** Ids of the tasks a volunteer has raised a hand on. */
	async listCandidateTaskIds(volunteerId: number): Promise<number[]> {
		const rows = await this.db
			.select({ taskId: taskCandidates.taskId })
			.from(taskCandidates)
			.where(eq(taskCandidates.volunteerId, volunteerId));
		return rows.map((r) => r.taskId);
	}

	/**
	 * A volunteer withdraws from a task they hold. If no assignees remain the
	 * task returns to `idle` (available again); the task's group and project
	 * followers are told either way.
	 */
	async refuseTask(id: number, volunteerId: number): Promise<Task> {
		const result = await this.db.transaction(async (tx) => {
			const [task] = await tx
				.select()
				.from(tasks)
				.where(and(eq(tasks.id, id), isNull(tasks.deletedAt)));
			if (!task) throw new ServiceError('task_not_found', `Sarcina ${id} nu există`);
			if (task.status === 'finished' || task.status === 'canceled')
				throw new ServiceError('task_not_working', `Sarcina ${id} nu mai este activă`);

			const [assignment] = await tx
				.select({ volunteerId: taskAssignees.volunteerId })
				.from(taskAssignees)
				.where(and(eq(taskAssignees.taskId, id), eq(taskAssignees.volunteerId, volunteerId)));
			if (!assignment)
				throw new ServiceError('not_assignee', 'Nu ești responsabil pentru această sarcină');

			await tx
				.delete(taskAssignees)
				.where(and(eq(taskAssignees.taskId, id), eq(taskAssignees.volunteerId, volunteerId)));
			await tx
				.delete(taskCandidates)
				.where(and(eq(taskCandidates.taskId, id), eq(taskCandidates.volunteerId, volunteerId)));

			// Nobody left: the task is up for grabs again.
			const [{ count }] = await tx
				.select({ count: sql<number>`count(*)` })
				.from(taskAssignees)
				.where(eq(taskAssignees.taskId, id));
			if (count === 0)
				await tx.update(tasks).set({ status: 'idle', startedAt: null }).where(eq(tasks.id, id));

			const [row] = await tx.select().from(tasks).where(eq(tasks.id, id));
			return { task: toTask(row), becameAvailable: count === 0 };
		});

		if (result.task.projectId) await this.notifyProjectTaskRefused(result.task, volunteerId);

		const who = await this.getVolunteer(volunteerId);
		const name = who ? volunteerName(who) : `#${volunteerId}`;
		if (result.becameAvailable) {
			// Web-created tasks have no group to shout into and (often) no
			// project; admins are the only audience that can re-open them.
			if (result.task.projectId === null && result.task.groupChatId === null)
				await this.notifyAdminsTaskAvailable(result.task, volunteerId);
			notifyGroup(
				result.task.groupChatId,
				`↩ ${name} a renunțat la #${result.task.id} «${result.task.title}» — sarcina e din nou ` +
					`disponibilă! Preia-o cu /accept_sarcina ${result.task.id}`
			);
		} else
			notifyGroup(
				result.task.groupChatId,
				`↩ ${name} a renunțat la #${result.task.id} «${result.task.title}».`
			);

		return result.task;
	}

	async finishTask(id: number, volunteerId: number): Promise<Task> {
		const now = new Date();
		const result = await this.db.transaction(async (tx) => {
			const [task] = await tx
				.select()
				.from(tasks)
				.where(and(eq(tasks.id, id), isNull(tasks.deletedAt)));
			if (!task) return null;

			if (task.status === 'finished' || task.status === 'canceled')
				return 'task_not_working' as const;
			// Deliverables must be started; events can be closed from idle
			// (attendance is recorded even before the flip job exists).
			if (task.kind === 'task' && task.status !== 'working') return 'task_not_working' as const;

			const assignees = await tx
				.select({ volunteerId: taskAssignees.volunteerId })
				.from(taskAssignees)
				.where(eq(taskAssignees.taskId, id));
			if (!assignees.some((a) => a.volunteerId === volunteerId)) return 'not_assignee' as const;

			// Hard gate: a parent finishes only when all its subtasks are closed.
			const openChildren = await tx
				.select({ count: sql<number>`count(*)` })
				.from(tasks)
				.where(
					and(eq(tasks.parentId, id), ne(tasks.status, 'finished'), ne(tasks.status, 'canceled'))
				);
			if (openChildren[0].count > 0) return 'subtasks_open' as const;

			const finishedAt = now.toISOString();
			const early =
				task.kind === 'task' &&
				task.deadline !== null &&
				new Date(task.deadline).getTime() > now.getTime()
					? EARLY_BONUS
					: 0;
			const award = task.points + early;

			const [updated] = await tx
				.update(tasks)
				.set({ status: 'finished', finishedAt, points: award })
				.where(eq(tasks.id, id))
				.returning();

			// Full award to every assignee, each with their own ledger entry.
			for (const { volunteerId: vid } of assignees) {
				await tx.insert(pointsEvents).values({
					volunteerId: vid,
					taskId: id,
					amount: award,
					reason: early > 0 ? 'finish_early' : 'finish'
				});
				await tx
					.update(volunteers)
					.set({ points: sql`${volunteers.points} + ${award}` })
					.where(eq(volunteers.id, vid));
			}

			return updated;
		});

		if (!result || typeof result === 'string') {
			const [existing] = await this.db
				.select()
				.from(tasks)
				.where(and(eq(tasks.id, id), isNull(tasks.deletedAt)));
			if (!existing) throw new ServiceError('task_not_found', `Sarcina ${id} nu există`);
			if (result === 'not_assignee')
				throw new ServiceError('not_assignee', 'Sarcina nu este asignată ție');
			if (result === 'subtasks_open')
				throw new ServiceError(
					'subtasks_open',
					'Sarcina are sub-sarcini neterminate — termină-le pe toate mai întâi'
				);
			throw new ServiceError('task_not_working', `Sarcina ${id} nu este în lucru`);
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

	/** Points total plus the ledger that explains it. */
	async getPointsHistory(volunteerId: number): Promise<{ points: number; events: PointsEvent[] }> {
		const [points, eventRows] = await Promise.all([
			this.getPoints(volunteerId),
			this.db
				.select()
				.from(pointsEvents)
				.where(eq(pointsEvents.volunteerId, volunteerId))
				.orderBy(desc(pointsEvents.id))
				.limit(50)
		]);
		return { points, events: eventRows.map(toPointsEvent) };
	}

	async addNote(taskId: number, authorId: number | null, text: string): Promise<Note> {
		const [task] = await this.db
			.select()
			.from(tasks)
			.where(and(eq(tasks.id, taskId), isNull(tasks.deletedAt)));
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
		const [existing] = await this.db
			.select()
			.from(tasks)
			.where(and(eq(tasks.id, id), isNull(tasks.deletedAt)));
		if (!existing) throw new ServiceError('task_not_found', `Sarcina ${id} nu există`);

		if (actorId !== undefined && status === 'canceled') {
			const assignees = await this.db
				.select({ volunteerId: taskAssignees.volunteerId })
				.from(taskAssignees)
				.where(eq(taskAssignees.taskId, id));
			const isAssignee = assignees.some((a) => a.volunteerId === actorId);
			const actor = await this.getVolunteer(actorId);
			const canCancel = actor && (isAdminRole(actor.role) || isAssignee);
			if (!canCancel)
				throw new ServiceError(
					'forbidden',
					'Doar administratorii sau responsabili pot anula sarcina'
				);
		}

		if (actorId !== undefined && status === 'idle' && existing.status === 'canceled') {
			const actor = await this.getVolunteer(actorId);
			if (!actor || !isAdminRole(actor.role))
				throw new ServiceError('forbidden', 'Doar administratorii pot reactiva sarcinile anulate');
		}

		const [row] = await this.db.update(tasks).set({ status }).where(eq(tasks.id, id)).returning();
		return toTask(row);
	}

	// --- trash (soft delete + auto-purge) ---

	/**
	 * Moves a task to the trash (admin only): it disappears from every list and
	 * can no longer be claimed or edited, but stays recoverable until the
	 * scheduled job purges it after TRASH_RETENTION_MS. Subtasks go with their
	 * parent — the one-level hierarchy stays atomic — and edges where the task
	 * blocks something are dropped (a gone task can't keep others waiting).
	 */
	async trashTask(id: number, actorId: number): Promise<Task> {
		const [existing] = await this.db.select().from(tasks).where(eq(tasks.id, id));
		if (!existing) throw new ServiceError('task_not_found', `Sarcina ${id} nu există`);

		// Deleting follows the edit matrix (§4.3 — no delete-only cells).
		const actor = await this.loadActorContext(actorId);
		if (!actor) throw new ServiceError('forbidden', 'Contul nu există');
		const target = await this.loadTaskTarget(existing);
		if (!canDeleteTask(actor, target.task, target.project))
			throw new ServiceError('forbidden', 'Nu ai dreptul să ștergi această sarcină');

		const deletedAt = new Date().toISOString();
		const result = await this.db.transaction(async (tx) => {
			const [row] = await tx.select().from(tasks).where(eq(tasks.id, id));
			if (!row) throw new ServiceError('task_not_found', `Sarcina ${id} nu există`);
			if (row.deletedAt) throw new ServiceError('task_not_found', `Sarcina ${id} e deja în coș`);

			const children = await tx.select({ id: tasks.id }).from(tasks).where(eq(tasks.parentId, id));
			const ids = [id, ...children.map((c) => c.id)];
			for (const tid of ids) await tx.update(tasks).set({ deletedAt }).where(eq(tasks.id, tid));
			await tx.delete(taskDeps).where(inArray(taskDeps.blockedById, ids));
			// Suggestion flow dies with the task (§5.1: the suggester chose
			// delete over edit+resuggest).
			await tx
				.delete(taskSuggestions)
				.where(
					and(
						inArray(taskSuggestions.taskId, ids),
						inArray(taskSuggestions.status, ['pending', 'rejected'])
					)
				);

			const [updated] = await tx.select().from(tasks).where(eq(tasks.id, id));
			return updated;
		});
		return toTask(result);
	}

	/** Restores a trashed task (and its trash-mates from the same delete). */
	async restoreTask(id: number, actorId: number): Promise<Task> {
		const [existing] = await this.db.select().from(tasks).where(eq(tasks.id, id));
		if (!existing) throw new ServiceError('task_not_found', `Sarcina ${id} nu există`);

		// Restoring = undoing a delete: whoever may edit the task may restore it.
		const actor = await this.loadActorContext(actorId);
		if (!actor) throw new ServiceError('forbidden', 'Contul nu există');
		const target = await this.loadTaskTarget(existing);
		if (!canEditTask(actor, target.task, target.project))
			throw new ServiceError('forbidden', 'Nu ai dreptul să restaurezi această sarcină');

		const result = await this.db.transaction(async (tx) => {
			const [row] = await tx.select().from(tasks).where(eq(tasks.id, id));
			if (!row || !row.deletedAt)
				throw new ServiceError('task_not_found', `Sarcina ${id} nu este în coș`);

			// Walk up to the highest trashed ancestor so restoring a subtask
			// revives the whole group it was deleted with (never a lone task
			// still hidden under a trashed parent).
			let rootId = id;
			let parentId = row.parentId;
			while (parentId !== null) {
				const [parent] = await tx.select().from(tasks).where(eq(tasks.id, parentId));
				if (!parent || !parent.deletedAt) break;
				rootId = parentId;
				parentId = parent.parentId;
			}

			const [root] = await tx.select().from(tasks).where(eq(tasks.id, rootId));
			const stamp = root?.deletedAt ?? row.deletedAt;
			const group = await tx
				.select({ id: tasks.id })
				.from(tasks)
				.where(
					and(eq(tasks.deletedAt, stamp), or(eq(tasks.id, rootId), eq(tasks.parentId, rootId)))
				);
			const restoreIds = new Set(group.map((g) => g.id));
			restoreIds.add(id);
			await tx
				.update(tasks)
				.set({ deletedAt: null })
				.where(inArray(tasks.id, [...restoreIds]));

			const [updated] = await tx.select().from(tasks).where(eq(tasks.id, id));
			return updated;
		});
		return toTask(result);
	}

	/** Lists everything currently in the trash (newest removal first). */
	async listTrash(): Promise<TaskListItem[]> {
		const rows = await this.db
			.select()
			.from(tasks)
			.where(isNotNull(tasks.deletedAt))
			.orderBy(desc(tasks.deletedAt), desc(tasks.id));
		return this.assembleListItems(rows);
	}

	/** Hard-deletes one trashed task right now, without waiting for the timer. */
	async purgeTrashTask(id: number, actorId: number): Promise<void> {
		const actor = await this.getVolunteer(actorId);
		if (!actor || !isAdminRole(actor.role))
			throw new ServiceError('forbidden', 'Doar administratorii pot șterge definitiv sarcini');

		await this.db.transaction(async (tx) => {
			const [row] = await tx.select().from(tasks).where(eq(tasks.id, id));
			if (!row) throw new ServiceError('task_not_found', `Sarcina ${id} nu există`);
			if (!row.deletedAt) throw new ServiceError('task_not_found', `Sarcina ${id} nu este în coș`);
			await this.purgeTaskRows(tx, id);
		});
	}

	/**
	 * Removes trashed tasks older than the retention period. Called by the
	 * periodic job; returns how many root tasks were purged.
	 */
	async purgeExpiredDeletedTasks(): Promise<number> {
		const cutoff = new Date(Date.now() - TRASH_RETENTION_MS).toISOString();
		const rows = await this.db
			.select({ id: tasks.id })
			.from(tasks)
			.where(and(isNotNull(tasks.deletedAt), sql`${tasks.deletedAt} <= ${cutoff}`));
		if (rows.length === 0) return 0;
		await this.db.transaction(async (tx) => {
			for (const { id } of rows) await this.purgeTaskRows(tx, id);
		});
		return rows.length;
	}

	/**
	 * Eliminates a task and everything attached to it: dependency edges (both
	 * directions), assignees, candidates, notes and ledger entries. Points
	 * already awarded stay on the volunteers — only the ledger lines for the
	 * vanished tasks are dropped, so the FK graph keeps its shape.
	 */
	private async purgeTaskRows(tx: DbTx, id: number): Promise<void> {
		const children = await tx.select({ id: tasks.id }).from(tasks).where(eq(tasks.parentId, id));
		const ids = [...children.map((c) => c.id), id];
		await tx
			.delete(taskDeps)
			.where(or(inArray(taskDeps.taskId, ids), inArray(taskDeps.blockedById, ids)));
		await tx.delete(taskAssignees).where(inArray(taskAssignees.taskId, ids));
		await tx.delete(taskCandidates).where(inArray(taskCandidates.taskId, ids));
		await tx.delete(notes).where(inArray(notes.taskId, ids));
		await tx.delete(pointsEvents).where(inArray(pointsEvents.taskId, ids));
		await tx.delete(tasks).where(inArray(tasks.id, ids));
	}

	// --- dependencies (blocked-by, soft) ---

	/** Adds a `taskId` blocked-by `blockedById` edge, rejecting cycles. */
	/**
	 * Edge gate for blocked-by relations: the actor must be able to edit OR
	 * be assigned to the task they are blocking (§5.2 wants plain members
	 * wiring edges on work they carry — e.g. a receiver dept member blocking
	 * their task on a shared one), and must be able to SEE the blocker
	 * (references never point outside a viewer's world).
	 */
	private async assertDependencyEdge(
		actorId: number | undefined,
		taskId: number,
		blockerId: number
	): Promise<void> {
		if (actorId === undefined) return; // internal/test call
		const actor = await this.loadActorContext(actorId);
		if (!actor) throw new ServiceError('forbidden', 'Contul nu există');
		const [task] = await this.db
			.select()
			.from(tasks)
			.where(and(eq(tasks.id, taskId), isNull(tasks.deletedAt)));
		if (!task) throw new ServiceError('task_not_found', `Sarcina ${taskId} nu există`);
		const target = await this.loadTaskTarget(task);
		const [assigned] = await this.db
			.select({ volunteerId: taskAssignees.volunteerId })
			.from(taskAssignees)
			.where(and(eq(taskAssignees.taskId, taskId), eq(taskAssignees.volunteerId, actorId)));
		if (!canEditTask(actor, target.task, target.project) && !assigned)
			throw new ServiceError(
				'forbidden',
				'Doar editorii sau responsabilii sarcinii pot lega dependențe'
			);
		const [seen] = await this.db
			.select({ id: tasks.id })
			.from(tasks)
			.where(and(eq(tasks.id, blockerId), this.visibilityFilter(actor)));
		if (!seen) throw new ServiceError('task_not_found', `Sarcina ${blockerId} nu există`);
	}

	async addDependency(taskId: number, blockedById: number, actorId?: number): Promise<void> {
		if (taskId === blockedById)
			throw new ServiceError('dependency_cycle', 'O sarcină nu poate depinde de ea însăși');
		await this.assertDependencyEdge(actorId, taskId, blockedById);
		const [task] = await this.db
			.select()
			.from(tasks)
			.where(and(eq(tasks.id, taskId), isNull(tasks.deletedAt)));
		if (!task) throw new ServiceError('task_not_found', `Sarcina ${taskId} nu există`);
		const [blocker] = await this.db
			.select()
			.from(tasks)
			.where(and(eq(tasks.id, blockedById), isNull(tasks.deletedAt)));
		if (!blocker) throw new ServiceError('task_not_found', `Sarcina ${blockedById} nu există`);

		// Walk the blocker's own blockers; reaching taskId would close a cycle.
		let frontier = [blockedById];
		const seen = new Set<number>([blockedById]);
		while (frontier.length > 0) {
			const next: number[] = [];
			for (const id of frontier) {
				const ups = await this.db
					.select({ blockedById: taskDeps.blockedById })
					.from(taskDeps)
					.where(eq(taskDeps.taskId, id));
				for (const { blockedById: up } of ups) {
					if (up === taskId)
						throw new ServiceError('dependency_cycle', 'Această dependență ar crea un ciclu');
					if (!seen.has(up)) {
						seen.add(up);
						next.push(up);
					}
				}
			}
			frontier = next;
		}

		await this.db.insert(taskDeps).values({ taskId, blockedById }).onConflictDoNothing();
	}

	async removeDependency(taskId: number, blockedById: number, actorId?: number): Promise<void> {
		await this.assertDependencyEdge(actorId, taskId, blockedById);
		await this.db
			.delete(taskDeps)
			.where(and(eq(taskDeps.taskId, taskId), eq(taskDeps.blockedById, blockedById)));
	}

	// --- projects ---

	async createProject(
		input: { title: string; description?: string | null },
		actorId: number
	): Promise<Project> {
		// §4.3: creation is owner + administrators (D14).
		const actor = await this.loadActorContext(actorId);
		if (!actor || !canCreateProject(actor))
			throw new ServiceError('forbidden', 'Doar administratorii pot crea proiecte');
		const [row] = await this.db
			.insert(projects)
			.values({ title: input.title, description: input.description ?? null, createdBy: actorId })
			.returning();
		// The creator leads from day one (assignment is otherwise owner/admin
		// territory; without a lead the first department link would lock even
		// the creator out under strict D8).
		await this.db
			.insert(projectLeads)
			.values({ projectId: row.id, memberId: actorId })
			.onConflictDoNothing();
		return toProject(row);
	}

	async listProjects(volunteerId?: number): Promise<ProjectSummary[]> {
		const [rows, taskCounts, memberCounts, myMemberships] = await Promise.all([
			this.db.select().from(projects).orderBy(projects.id),
			this.db
				.select({ projectId: tasks.projectId, count: sql<number>`count(*)` })
				.from(tasks)
				.where(isNull(tasks.deletedAt))
				.groupBy(tasks.projectId),
			this.db
				.select({ projectId: projectMembers.projectId, count: sql<number>`count(*)` })
				.from(projectMembers)
				.groupBy(projectMembers.projectId),
			volunteerId
				? this.db
						.select({ projectId: projectMembers.projectId })
						.from(projectMembers)
						.where(eq(projectMembers.memberId, volunteerId))
				: Promise.resolve([] as { projectId: number }[])
		]);
		const context =
			volunteerId !== undefined ? await this.loadActorContext(volunteerId) : undefined;
		const tasksBy = new Map(taskCounts.map((t) => [t.projectId, t.count]));
		const membersBy = new Map(memberCounts.map((m) => [m.projectId, m.count]));
		const mine = new Set(myMemberships.map((m) => m.projectId));
		const out: ProjectSummary[] = [];
		for (const r of rows) {
			// Join eligibility (D15/§7): dept-specific projects only accept
			// members of their linked departments — the UI hides the button.
			const ref = await this.loadProjectRef(r.id);
			const canJoin =
				context !== null && context !== undefined
					? canJoinProject(context, { ...ref, scope: r.scope })
					: false;
			out.push({
				...toProject(r),
				taskCount: tasksBy.get(r.id) ?? 0,
				followerCount: membersBy.get(r.id) ?? 0,
				following: mine.has(r.id),
				canJoin
			});
		}
		return out;
	}

	async getProject(id: number): Promise<Project | null> {
		const [row] = await this.db.select().from(projects).where(eq(projects.id, id));
		return row ? toProject(row) : null;
	}

	async updateProject(
		id: number,
		patch: {
			title?: string;
			description?: string | null;
			status?: 'active' | 'archived';
			scope?: ProjectScope;
		},
		actorId?: number
	): Promise<Project> {
		const [existing] = await this.db.select().from(projects).where(eq(projects.id, id));
		if (!existing) throw new ServiceError('project_not_found', `Proiectul ${id} nu există`);

		// With an actor: the engine decides (§4.3 "edit project data" —
		// owner, linked admins, the lead; unlinked projects = transition).
		if (actorId !== undefined) {
			const actor = await this.loadActorContext(actorId);
			if (!actor) throw new ServiceError('forbidden', 'Contul nu există');
			const ref = await this.loadProjectRef(id);
			if (!canEditProject(actor, ref))
				throw new ServiceError('forbidden', 'Nu poți edita datele acestui proiect');
		}

		// A department-scoped project needs at least one linked department —
		// zero links would make it unjoinable for everyone (§7).
		if (patch.scope === 'department') {
			const ref = await this.loadProjectRef(id);
			if (ref.departmentIds.length === 0)
				throw new ServiceError('invalid_target', 'Leagă mai întâi cel puțin un departament');
		}

		const [row] = await this.db.update(projects).set(patch).where(eq(projects.id, id)).returning();
		return toProject(row);
	}

	/** Links a project to a department (§7 eligibility + the D8 flip). */
	async linkProjectDepartment(
		projectId: number,
		departmentId: number,
		actorId: number
	): Promise<number[]> {
		const actor = await this.loadActorContext(actorId);
		if (!actor) throw new ServiceError('forbidden', 'Contul nu există');
		const project = await this.getProject(projectId);
		if (!project) throw new ServiceError('project_not_found', `Proiectul ${projectId} nu există`);
		const ref = await this.loadProjectRef(projectId);
		if (!canEditProject(actor, ref))
			throw new ServiceError('forbidden', 'Nu poți modifica legăturile acestui proiect');
		const [dept] = await this.db
			.select({ id: departments.id })
			.from(departments)
			.where(eq(departments.id, departmentId));
		if (!dept)
			throw new ServiceError('department_not_found', `Departamentul ${departmentId} nu există`);

		await this.db
			.insert(projectDepartments)
			.values({ projectId, departmentId })
			.onConflictDoNothing();
		return (await this.loadProjectRef(projectId)).departmentIds;
	}

	/** Unlinks a department; a dept-scoped project must keep at least one. */
	async unlinkProjectDepartment(
		projectId: number,
		departmentId: number,
		actorId: number
	): Promise<number[]> {
		const actor = await this.loadActorContext(actorId);
		if (!actor) throw new ServiceError('forbidden', 'Contul nu există');
		const project = await this.getProject(projectId);
		if (!project) throw new ServiceError('project_not_found', `Proiectul ${projectId} nu există`);
		const ref = await this.loadProjectRef(projectId);
		if (!canEditProject(actor, ref))
			throw new ServiceError('forbidden', 'Nu poți modifica legăturile acestui proiect');
		if (!ref.departmentIds.includes(departmentId)) return ref.departmentIds; // idempotent
		if (project.scope === 'department' && ref.departmentIds.length === 1)
			throw new ServiceError(
				'invalid_target',
				'Proiectul departamental are nevoie de cel puțin un departament'
			);

		await this.db
			.delete(projectDepartments)
			.where(
				and(
					eq(projectDepartments.projectId, projectId),
					eq(projectDepartments.departmentId, departmentId)
				)
			);
		return (await this.loadProjectRef(projectId)).departmentIds;
	}

	/** Appoints a project lead (§7: administrators' work, D8-transition aware). */
	async addProjectLead(projectId: number, memberId: number, actorId: number): Promise<Volunteer[]> {
		const actor = await this.loadActorContext(actorId);
		if (!actor) throw new ServiceError('forbidden', 'Contul nu există');
		const project = await this.getProject(projectId);
		if (!project) throw new ServiceError('project_not_found', `Proiectul ${projectId} nu există`);
		const ref = await this.loadProjectRef(projectId);
		if (!canAssignProjectLead(actor, ref))
			throw new ServiceError(
				'forbidden',
				'Doar administratorii pot numi administratori de proiect'
			);
		const member = await this.getVolunteer(memberId);
		if (!member) throw new ServiceError('volunteer_not_found', `Voluntarul ${memberId} nu există`);

		await this.db.insert(projectLeads).values({ projectId, memberId }).onConflictDoNothing();
		return this.listProjectLeads(projectId);
	}

	/** Removes a lead — owner/linked admins, or the lead leaving (§7). */
	async removeProjectLead(
		projectId: number,
		memberId: number,
		actorId: number
	): Promise<Volunteer[]> {
		const actor = await this.loadActorContext(actorId);
		if (!actor) throw new ServiceError('forbidden', 'Contul nu există');
		const project = await this.getProject(projectId);
		if (!project) throw new ServiceError('project_not_found', `Proiectul ${projectId} nu există`);
		const ref = await this.loadProjectRef(projectId);
		if (actorId !== memberId && !canAssignProjectLead(actor, ref))
			throw new ServiceError(
				'forbidden',
				'Doar administratorii pot schimba administratorii de proiect'
			);

		await this.db
			.delete(projectLeads)
			.where(and(eq(projectLeads.projectId, projectId), eq(projectLeads.memberId, memberId)));
		return this.listProjectLeads(projectId);
	}

	/** Self-service project join (D15): eligibility per the project's scope. */
	async followProject(projectId: number, volunteerId: number): Promise<void> {
		const project = await this.getProject(projectId);
		if (!project) throw new ServiceError('project_not_found', `Proiectul ${projectId} nu există`);
		const actor = await this.loadActorContext(volunteerId);
		if (!actor) throw new ServiceError('forbidden', 'Contul nu există');
		const ref = await this.loadProjectRef(projectId);
		if (!canJoinProject(actor, { ...ref, scope: project.scope }))
			throw new ServiceError('forbidden', 'Poți intra doar în proiectele departamentelor tale');
		await this.db
			.insert(projectMembers)
			.values({ projectId, memberId: volunteerId })
			.onConflictDoNothing();
	}

	async unfollowProject(projectId: number, volunteerId: number): Promise<void> {
		await this.db
			.delete(projectMembers)
			.where(
				and(eq(projectMembers.projectId, projectId), eq(projectMembers.memberId, volunteerId))
			);
	}

	/** Board action: puts a project follower straight onto one of its tasks. */
	async preassignFollower(taskId: number, volunteerId: number, actorId: number): Promise<Task> {
		const actor = await this.getVolunteer(actorId);
		if (!actor || !isAdminRole(actor.role))
			throw new ServiceError('forbidden', 'Doar administratorii pot asigna voluntari');

		const [task] = await this.db
			.select()
			.from(tasks)
			.where(and(eq(tasks.id, taskId), isNull(tasks.deletedAt)));
		if (!task) throw new ServiceError('task_not_found', `Sarcina ${taskId} nu există`);

		await this.db.insert(taskAssignees).values({ taskId, volunteerId }).onConflictDoNothing();
		await this.maybeStartTask(this.db, taskId);

		const updated = toTask((await this.db.select().from(tasks).where(eq(tasks.id, taskId)))[0]);
		if (updated.projectId) await this.notifyProjectTaskAssigned(updated, volunteerId, actorId);
		return updated;
	}

	// --- departments (Robotyaga §3/§6) ---

	async listDepartments(): Promise<Department[]> {
		const [rows, members] = await Promise.all([
			this.db.select().from(departments).orderBy(departments.id),
			this.db.select().from(departmentMembers).orderBy(departmentMembers.memberId)
		]);
		const byDept = new Map<number, number[]>();
		for (const m of members) {
			const list = byDept.get(m.departmentId) ?? [];
			list.push(m.memberId);
			byDept.set(m.departmentId, list);
		}
		return rows.map((r) => ({
			id: r.id,
			name: r.name,
			memberIds: byDept.get(r.id) ?? [],
			createdAt: toDate(r.createdAt).toISOString()
		}));
	}

	/** Owner-only (§4.3): administrators cannot create departments. */
	async createDepartment(name: string, actorId: number): Promise<Department> {
		const actor = await this.loadActorContext(actorId);
		if (!actor || !canCreateDepartment(actor))
			throw new ServiceError('forbidden', 'Doar proprietarul poate crea departamente');
		const [row] = await this.db.insert(departments).values({ name: name.trim() }).returning();
		return {
			id: row.id,
			name: row.name,
			memberIds: [],
			createdAt: toDate(row.createdAt).toISOString()
		};
	}

	/** Settings edit: owner + the department's own administrators (§4.2). */
	async updateDepartment(
		id: number,
		patch: { name?: string },
		actorId: number
	): Promise<Department> {
		const actor = await this.loadActorContext(actorId);
		if (!actor || !canEditDepartmentSettings(actor, id))
			throw new ServiceError('forbidden', 'Poți edita doar setările departamentelor tale');
		const [row] = await this.db
			.update(departments)
			.set({ name: patch.name === undefined ? undefined : patch.name?.trim() })
			.where(eq(departments.id, id))
			.returning();
		if (!row) throw new ServiceError('department_not_found', `Departamentul ${id} nu există`);
		return this.hydrateDepartment(row);
	}

	/**
	 * Owner-only (§4.3). Refuses while tasks are rooted here or a project is
	 * linked — the spec fixes deletion rights but not cascades, so nothing
	 * orphaned may be destroyed; memberships drop with the department.
	 */
	async deleteDepartment(id: number, actorId: number): Promise<void> {
		const actor = await this.loadActorContext(actorId);
		if (!actor || !canDeleteDepartment(actor))
			throw new ServiceError('forbidden', 'Doar proprietarul poate șterge departamente');
		const [dept] = await this.db.select().from(departments).where(eq(departments.id, id));
		if (!dept) throw new ServiceError('department_not_found', `Departamentul ${id} nu există`);

		const [rooted, linked] = await Promise.all([
			this.db
				.select({ n: sql<number>`count(*)` })
				.from(tasks)
				.where(and(eq(tasks.rootKind, 'department'), eq(tasks.rootId, id))),
			this.db
				.select({ n: sql<number>`count(*)` })
				.from(projectDepartments)
				.where(eq(projectDepartments.departmentId, id))
		]);
		if (rooted[0].n > 0)
			throw new ServiceError(
				'department_in_use',
				'Departamentul are sarcini rădăcinate în el — mută-le mai întâi pe alt nivel'
			);
		if (linked[0].n > 0)
			throw new ServiceError(
				'department_in_use',
				'Departamentul e legat de proiecte (dezleagă-le mai întâi)'
			);

		await this.db.transaction(async (tx) => {
			await tx.delete(departmentMembers).where(eq(departmentMembers.departmentId, id));
			await tx.delete(departments).where(eq(departments.id, id));
		});
	}

	/**
	 * Adds a member (§4.2 + D3): the owner may add anyone; a department's
	 * own administrators may add plain members — but adding an
	 * administrator-role member *is* the department-administrator
	 * assignment, which stays owner-only.
	 */
	async addDepartmentMember(
		deptId: number,
		memberId: number,
		actorId: number
	): Promise<Department> {
		await this.assertCanWriteMembership(deptId, memberId, actorId);
		await this.db
			.insert(departmentMembers)
			.values({ departmentId: deptId, memberId })
			.onConflictDoNothing();
		const [row] = await this.db.select().from(departments).where(eq(departments.id, deptId));
		return this.hydrateDepartment(row);
	}

	async removeDepartmentMember(
		deptId: number,
		memberId: number,
		actorId: number
	): Promise<Department> {
		await this.assertCanWriteMembership(deptId, memberId, actorId);
		await this.db
			.delete(departmentMembers)
			.where(
				and(eq(departmentMembers.departmentId, deptId), eq(departmentMembers.memberId, memberId))
			);
		const [row] = await this.db.select().from(departments).where(eq(departments.id, deptId));
		return this.hydrateDepartment(row);
	}

	/** Shared rules for add/remove membership writes. */
	private async assertCanWriteMembership(
		deptId: number,
		memberId: number,
		actorId: number
	): Promise<void> {
		const [dept] = await this.db.select().from(departments).where(eq(departments.id, deptId));
		if (!dept) throw new ServiceError('department_not_found', `Departamentul ${deptId} nu există`);
		const target = await this.getVolunteer(memberId);
		if (!target) throw new ServiceError('volunteer_not_found', `Voluntarul ${memberId} nu există`);

		const actor = await this.loadActorContext(actorId);
		if (!actor) throw new ServiceError('forbidden', 'Contul nu există');
		// Administrator-role targets: adding/removing them IS the
		// department-administrator assignment — owner-only (§4.2).
		if (!isOwner(actor) && (target.role === 'owner' || target.role === 'administrator')) {
			throw new ServiceError(
				'forbidden',
				'Doar proprietarul poate adăuga sau scoate administratori din departamente'
			);
		}
		if (!canWriteDepartmentMembership(actor, deptId))
			throw new ServiceError('forbidden', 'Poți modifica membrii doar la departamentele tale');
	}

	private async hydrateDepartment(row: typeof departments.$inferSelect): Promise<Department> {
		const members = await this.db
			.select({ memberId: departmentMembers.memberId })
			.from(departmentMembers)
			.where(eq(departmentMembers.departmentId, row.id))
			.orderBy(departmentMembers.memberId);
		return {
			id: row.id,
			name: row.name,
			memberIds: members.map((m) => m.memberId),
			createdAt: toDate(row.createdAt).toISOString()
		};
	}

	// --- suggestions (Robotyaga §5.1) ---

	/**
	 * Proposes transferring a task's root to a department or project (§5.1
	 * step 1-2): the task stays hidden from every normal list until the
	 * receiver accepts (root transfer + publish) or rejects (task → stale).
	 * Suggesters are owner/administrators (§4.3); only what the suggester
	 * can *see* may be suggested, and only idle or stale tasks (never
	 * in-flight work).
	 */
	async suggestTask(
		taskId: number,
		targetKind: TaskRootKind,
		targetId: number | null,
		actorId: number
	): Promise<TaskSuggestion> {
		const actor = await this.loadActorContext(actorId);
		if (!actor) throw new ServiceError('forbidden', 'Contul nu există');
		if (!canSuggestTask(actor))
			throw new ServiceError('forbidden', 'Doar administratorii pot sugera sarcini');
		if (targetKind === 'global' || targetId === null)
			throw new ServiceError(
				'invalid_target',
				'Poți sugera doar către un departament sau un proiect'
			);

		if (targetKind === 'department') {
			const [dept] = await this.db
				.select({ id: departments.id })
				.from(departments)
				.where(eq(departments.id, targetId));
			if (!dept)
				throw new ServiceError('department_not_found', `Departamentul ${targetId} nu există`);
		} else {
			const project = await this.getProject(targetId);
			if (!project) throw new ServiceError('project_not_found', `Proiectul ${targetId} nu există`);
			if (project.status !== 'active')
				throw new ServiceError('project_archived', 'Proiectul e arhivat și nu primește sarcini');
		}

		// The suggester can only offer what they can see (§5.1 step 1).
		const [task] = await this.db
			.select()
			.from(tasks)
			.where(and(eq(tasks.id, taskId), isNull(tasks.deletedAt), this.visibilityFilter(actor)));
		if (!task) throw new ServiceError('task_not_found', `Sarcina ${taskId} nu există`);
		if (task.status !== 'idle' && task.status !== 'stale')
			throw new ServiceError(
				'task_not_idle',
				'Se sugerează doar sarcini în așteptare sau respinse'
			);

		const [pending] = await this.db
			.select({ id: taskSuggestions.id })
			.from(taskSuggestions)
			.where(and(eq(taskSuggestions.taskId, taskId), eq(taskSuggestions.status, 'pending')));
		if (pending)
			throw new ServiceError('suggestion_exists', 'Sarcina are deja o sugestie în așteptare');

		const [row] = await this.db
			.insert(taskSuggestions)
			.values({ taskId, suggestedBy: actorId, targetKind, targetId })
			.returning();
		return await this.suggestionView(row);
	}

	/**
	 * The receiver decides (§5.1 steps 2-4). Accept: root transfers to the
	 * target, the task publishes (and leaves `stale` back to idle). Reject:
	 * the task becomes `stale` for its suggester to edit+resuggest or trash.
	 */
	async decideSuggestion(taskId: number, accept: boolean, actorId: number): Promise<Task> {
		const [suggestion] = await this.db
			.select()
			.from(taskSuggestions)
			.where(and(eq(taskSuggestions.taskId, taskId), eq(taskSuggestions.status, 'pending')));
		if (!suggestion)
			throw new ServiceError(
				'suggestion_not_found',
				`Nu există o sugestie în așteptare pentru sarcina ${taskId}`
			);

		const actor = await this.loadActorContext(actorId);
		if (!actor) throw new ServiceError('forbidden', 'Contul nu există');
		if (
			!canAcceptSuggestion(actor, {
				kind: suggestion.targetKind,
				id: suggestion.targetId
			})
		)
			throw new ServiceError('forbidden', 'Nu poți decide această sugestie');

		const now = new Date().toISOString();
		if (accept) {
			const [task] = await this.db
				.select()
				.from(tasks)
				.where(and(eq(tasks.id, taskId), isNull(tasks.deletedAt)));
			if (!task) throw new ServiceError('task_not_found', `Sarcina ${taskId} nu există`);

			// Root transfer (§5.1 step 3): the target becomes the root;
			// projectId follows it exactly (root is one level, D-invariant).
			const [updated] = await this.db
				.update(tasks)
				.set({
					rootKind: suggestion.targetKind,
					rootId: suggestion.targetId,
					projectId: suggestion.targetKind === 'project' ? suggestion.targetId : null,
					// transferred task must not inherit a global-visibility flag
					globalVisible: false,
					status: task.status === 'stale' ? 'idle' : task.status
				})
				.where(eq(tasks.id, taskId))
				.returning();
			await this.db
				.update(taskSuggestions)
				.set({ status: 'accepted', decidedAt: now })
				.where(eq(taskSuggestions.id, suggestion.id));
			// Root transferred → discovery into the NEW scope (§5.1 step 3).
			await this.notifyDiscovery(toTask(updated), actorId);
			return toTask(updated);
		}

		const [updated] = await this.db
			.update(tasks)
			.set({ status: 'stale' })
			.where(eq(tasks.id, taskId))
			.returning();
		await this.db
			.update(taskSuggestions)
			.set({ status: 'rejected', decidedAt: now })
			.where(eq(taskSuggestions.id, suggestion.id));
		if (!updated) throw new ServiceError('task_not_found', `Sarcina ${taskId} nu există`);
		return toTask(updated);
	}

	/**
	 * The suggestion view (§5.1/D9): the suggester's own pending/rejected
	 * rows plus pending rows targeting the caller's scopes (owner counts as
	 * receiver of everything — matrix §4.3).
	 */
	async listSuggestions(
		viewer: ActorContext
	): Promise<{ suggestion: TaskSuggestion; task: TaskListItem }[]> {
		const me = viewer.id;
		const isOwnerV = viewer.role === 'owner' ? 1 : 0;
		const isAdminV = viewer.role === 'administrator' ? 1 : 0;
		const rows = await this.db
			.select()
			.from(taskSuggestions)
			.where(
				or(
					and(
						eq(taskSuggestions.suggestedBy, me),
						inArray(taskSuggestions.status, ['pending', 'rejected'])
					),
					and(
						eq(taskSuggestions.status, 'pending'),
						or(
							and(
								eq(taskSuggestions.targetKind, 'department'),
								sql`(${isOwnerV} = 1 OR (${isAdminV} = 1 AND EXISTS (
									SELECT 1 FROM department_members dm
									WHERE dm.department_id = ${taskSuggestions.targetId} AND dm.member_id = ${me})))`
							),
							and(
								eq(taskSuggestions.targetKind, 'project'),
								sql`(${isOwnerV} = 1 OR EXISTS (
									SELECT 1 FROM project_leads pl
									WHERE pl.project_id = ${taskSuggestions.targetId} AND pl.member_id = ${me}))`
							)
						)
					)
				)
			)
			.orderBy(desc(taskSuggestions.id));
		if (rows.length === 0) return [];

		const taskIds = rows.map((r) => r.taskId);
		const items = await this.assembleListItems(
			await this.db.select().from(tasks).where(inArray(tasks.id, taskIds))
		);
		const byId = new Map(items.map((t) => [t.id, t]));
		const out: { suggestion: TaskSuggestion; task: TaskListItem }[] = [];
		for (const row of rows) {
			const task = byId.get(row.taskId);
			if (!task) continue; // trashed since (rows are cleaned on trash)
			out.push({ suggestion: await this.suggestionView(row), task });
		}
		return out;
	}

	/** Row → view with the target's display name resolved. */
	private async suggestionView(row: typeof taskSuggestions.$inferSelect): Promise<TaskSuggestion> {
		let targetName: string | null = null;
		if (row.targetKind === 'department' && row.targetId !== null) {
			const [d] = await this.db
				.select({ name: departments.name })
				.from(departments)
				.where(eq(departments.id, row.targetId));
			targetName = d?.name ?? null;
		} else if (row.targetKind === 'project' && row.targetId !== null) {
			const [p] = await this.db
				.select({ title: projects.title })
				.from(projects)
				.where(eq(projects.id, row.targetId));
			targetName = p?.title ?? null;
		}
		return {
			id: row.id,
			taskId: row.taskId,
			suggestedBy: row.suggestedBy,
			targetKind: row.targetKind,
			targetId: row.targetId,
			targetName,
			status: row.status as 'pending' | 'rejected',
			decidedAt: toNullableDate(row.decidedAt),
			createdAt: toDate(row.createdAt).toISOString()
		};
	}

	// --- shared tasks (Robotyaga §5.2) ---

	/**
	 * Shares a department-rooted task read-only with another department:
	 * the receiver's members see it and may use it in blocking relations,
	 * but only the owning department can accept or edit it.
	 */
	async shareTask(taskId: number, departmentId: number, actorId: number): Promise<TaskShare[]> {
		const actor = await this.loadActorContext(actorId);
		if (!actor) throw new ServiceError('forbidden', 'Contul nu există');
		const task = await this.shareableTask(taskId);
		if (task.rootKind !== 'department' || task.rootId === null)
			throw new ServiceError('invalid_target', 'Doar sarcinile unui departament pot fi partajate');
		if (!canShareTask(actor, task))
			throw new ServiceError('forbidden', 'Poți partaja doar sarcinile departamentului tău');
		if (departmentId === task.rootId)
			throw new ServiceError('invalid_target', 'Sarcina aparține deja acestui departament');
		const [dept] = await this.db
			.select({ id: departments.id })
			.from(departments)
			.where(eq(departments.id, departmentId));
		if (!dept)
			throw new ServiceError('department_not_found', `Departamentul ${departmentId} nu există`);

		const [existing] = await this.db
			.select({ revokedAt: taskShares.revokedAt })
			.from(taskShares)
			.where(and(eq(taskShares.taskId, taskId), eq(taskShares.departmentId, departmentId)));
		if (!existing) {
			await this.db.insert(taskShares).values({ taskId, departmentId });
		} else if (existing.revokedAt !== null) {
			// re-share after a revoke reactivates the same row
			await this.db
				.update(taskShares)
				.set({ revokedAt: null })
				.where(and(eq(taskShares.taskId, taskId), eq(taskShares.departmentId, departmentId)));
		}
		return this.taskShares(taskId);
	}

	/** The owning department revokes a share (§5.2). */
	async revokeShare(taskId: number, departmentId: number, actorId: number): Promise<TaskShare[]> {
		const actor = await this.loadActorContext(actorId);
		if (!actor) throw new ServiceError('forbidden', 'Contul nu există');
		const task = await this.shareableTask(taskId);
		if (task.rootKind !== 'department' || task.rootId === null)
			throw new ServiceError('invalid_target', 'Doar sarcinile unui departament pot fi partajate');
		if (!canShareTask(actor, task))
			throw new ServiceError('forbidden', 'Poți retrage doar partajările departamentului tău');
		await this.db
			.update(taskShares)
			.set({ revokedAt: new Date().toISOString() })
			.where(
				and(
					eq(taskShares.taskId, taskId),
					eq(taskShares.departmentId, departmentId),
					isNull(taskShares.revokedAt)
				)
			);
		return this.taskShares(taskId);
	}

	/** The task row as the sharing gate reads it. */
	private async shareableTask(taskId: number): Promise<TaskRef> {
		const [task] = await this.db
			.select({
				rootKind: tasks.rootKind,
				rootId: tasks.rootId,
				createdBy: tasks.createdBy
			})
			.from(tasks)
			.where(and(eq(tasks.id, taskId), isNull(tasks.deletedAt)));
		if (!task) throw new ServiceError('task_not_found', `Sarcina ${taskId} nu există`);
		return task;
	}

	/** Active shares of one task, with the department names resolved. */
	private async taskShares(taskId: number): Promise<TaskShare[]> {
		const rows = await this.db
			.select({ departmentId: taskShares.departmentId, createdAt: taskShares.createdAt })
			.from(taskShares)
			.innerJoin(departments, eq(taskShares.departmentId, departments.id))
			.where(and(eq(taskShares.taskId, taskId), isNull(taskShares.revokedAt)))
			.orderBy(taskShares.departmentId);
		const out: TaskShare[] = [];
		for (const row of rows) {
			const [d] = await this.db
				.select({ name: departments.name })
				.from(departments)
				.where(eq(departments.id, row.departmentId));
			out.push({
				departmentId: row.departmentId,
				departmentName: d?.name ?? null,
				sharedAt: toDate(row.createdAt).toISOString()
			});
		}
		return out;
	}

	/** True while the task has at least one active share (§5.2 accept rule). */
	private async hasActiveShare(taskId: number): Promise<boolean> {
		const [row] = await this.db
			.select({ id: taskShares.taskId })
			.from(taskShares)
			.where(and(eq(taskShares.taskId, taskId), isNull(taskShares.revokedAt)));
		return row !== undefined;
	}

	/**
	 * §5.2: on a shared task only the OWNING department's members may
	 * accept/offer — the owner counts (supremacy). Enforced after the
	 * visibility check, only when shares exist.
	 */
	private assertCanAcceptShared(
		viewer: ActorContext,
		task: { rootKind: string; rootId: number | null },
		shared: boolean
	): void {
		if (!shared || task.rootKind !== 'department' || task.rootId === null) return;
		if (isOwner(viewer) || viewer.departments.includes(task.rootId)) return;
		throw new ServiceError(
			'forbidden',
			'Doar membrii departamentului care deține sarcina pot accepta-o'
		);
	}

	// --- reminders & scheduled flips ---

	/**
	 * Open tasks whose reminder is due: a `kind='task'` deadline or a
	 * `kind='event'` startDate falls within the next 24h, and no reminder was
	 * sent yet (reminded_at guard). Already-past dates are skipped.
	 */
	async dueReminders(): Promise<
		{
			id: number;
			title: string;
			kind: TaskKind;
			groupChatId: number | null;
			deadline: string | null;
			startDate: string | null;
		}[]
	> {
		const now = Date.now();
		const in24h = new Date(now + 24 * 3600_000).toISOString();
		const nowIso = new Date(now).toISOString();
		const rows = await this.db
			.select({
				id: tasks.id,
				title: tasks.title,
				kind: tasks.kind,
				groupChatId: tasks.groupChatId,
				deadline: tasks.deadline,
				startDate: tasks.startDate
			})
			.from(tasks)
			.where(
				and(
					isNull(tasks.deletedAt),
					sql`${tasks.remindedAt} IS NULL`,
					ne(tasks.status, 'finished'),
					ne(tasks.status, 'canceled'),
					ne(tasks.status, 'stale'),
					sql`((${tasks.kind} = 'task' AND ${tasks.deadline} IS NOT NULL AND ${tasks.deadline} >= ${nowIso} AND ${tasks.deadline} <= ${in24h})
					OR (${tasks.kind} = 'event' AND ${tasks.startDate} IS NOT NULL AND ${tasks.startDate} >= ${nowIso} AND ${tasks.startDate} <= ${in24h}))`
				)
			);
		return rows.map((r) => ({
			...r,
			deadline: toNullableDate(r.deadline),
			startDate: toNullableDate(r.startDate)
		}));
	}

	async markReminded(id: number): Promise<void> {
		await this.db
			.update(tasks)
			.set({ remindedAt: new Date().toISOString() })
			.where(eq(tasks.id, id));
	}

	/** Flips event-kind tasks whose scheduled start has passed to working. Returns the count. */
	async startDueEvents(): Promise<number> {
		const nowIso = new Date().toISOString();
		const flipped = await this.db
			.update(tasks)
			.set({ status: 'working', startedAt: nowIso })
			.where(
				and(
					eq(tasks.kind, 'event'),
					eq(tasks.status, 'idle'),
					isNull(tasks.deletedAt),
					sql`${tasks.startDate} IS NOT NULL AND ${tasks.startDate} <= ${nowIso}`
				)
			)
			.returning({ id: tasks.id });
		return flipped.length;
	}

	// --- notifications (project activity outbox) ---

	/** Queues a DM for a volunteer; silently skipped for Telegram-less accounts. */
	async enqueueNotification(volunteerId: number, text: string): Promise<void> {
		const v = await this.getVolunteer(volunteerId);
		if (!v?.telegramId) return;
		await this.db.insert(notifications).values({ volunteerId, text });
	}

	/**
	 * DISCOVERY stream (Robotyaga §9 + decision D12): DMs every active
	 * member who can SEE the task and whose overrides want it —
	 * visibility-wins (any `all` match beats `none`), default = urgent only.
	 * Also posts into the linked chat of the task's own level (§10): urgent
	 * only, no per-chat overrides (D13). Directed events never route here.
	 */
	private async notifyDiscovery(task: Task, actorId?: number): Promise<void> {
		// Tag scope ids: the task's tag names through the registry (a name may
		// exist at several scopes — following any of them counts). Unknown
		// names simply have no followers yet → no rows to match.
		const tagIds = new Set<number>();
		if (task.tags.length > 0) {
			const rows = await this.db
				.select({ id: tags.id })
				.from(tags)
				.where(inArray(tags.name, task.tags));
			for (const r of rows) tagIds.add(r.id);
		}

		const deptScope = task.rootKind === 'department' ? task.rootId : null;
		const projScope = task.rootKind === 'project' ? task.rootId : null;

		// One pass over overrides, grouped per member.
		const overrides = await this.db.select().from(notificationOverrides);
		const byMember = new Map<number, typeof overrides>();
		for (const o of overrides) {
			const list = byMember.get(o.memberId) ?? [];
			list.push(o);
			byMember.set(o.memberId, list);
		}

		const text = await this.discoveryText(task);
		const members = await this.db.select().from(volunteers).where(eq(volunteers.active, true));
		for (const m of members) {
			if (m.id === actorId) continue;
			const ctx = await this.loadActorContext(m.id);
			if (!ctx) continue;
			// Visibility first: discovery can only reach the task's audience.
			const [seen] = await this.db
				.select({ id: tasks.id })
				.from(tasks)
				.where(and(eq(tasks.id, task.id), this.visibilityFilter(ctx)));
			if (!seen) continue;

			let muted = false;
			let wanted = false;
			for (const o of byMember.get(m.id) ?? []) {
				const matches =
					(o.scopeKind === 'department' && o.scopeId === deptScope) ||
					(o.scopeKind === 'project' && o.scopeId === projScope) ||
					(o.scopeKind === 'tag' && tagIds.has(o.scopeId));
				if (!matches) continue;
				if (o.mode === 'all') {
					wanted = true;
					break; // visibility-wins: a muted category never suppresses
				}
				muted = true;
			}
			if (wanted || (!muted && task.importance === 'urgent'))
				await this.enqueueNotification(m.id, text);
		}

		// §10 level chats: urgent discovery only, no per-chat overrides (D13).
		if (task.importance === 'urgent') {
			const linkRows = await this.db.select().from(chats);
			for (const g of linkRows) {
				const matches =
					(g.linkKind === 'org' && task.rootKind === 'global') ||
					(g.linkKind === 'department' &&
						task.rootKind === 'department' &&
						g.linkId === task.rootId) ||
					(g.linkKind === 'project' && task.rootKind === 'project' && g.linkId === task.rootId);
				if (matches) notifyGroup(g.chatId, text);
			}
		}
	}

	/** Discovery headline, with the root's name when it has one. */
	private async discoveryText(task: Task): Promise<string> {
		if (task.rootKind === 'department' && task.rootId !== null) {
			const [d] = await this.db
				.select({ name: departments.name })
				.from(departments)
				.where(eq(departments.id, task.rootId));
			return `📢 Sarcină nouă în «${d?.name ?? `departamentul ${task.rootId}`}»: #${task.id} ${task.title}`;
		}
		if (task.rootKind === 'project' && task.rootId !== null) {
			const [p] = await this.db
				.select({ title: projects.title })
				.from(projects)
				.where(eq(projects.id, task.rootId));
			return `📢 Sarcină nouă în «${p?.title ?? `proiectul ${task.rootId}`}»: #${task.id} ${task.title}`;
		}
		return `📢 Sarcină nouă: #${task.id} ${task.title}`;
	}

	/**
	 * DIRECTED stream + §5.3/D11: DM every accepter of a due task — always,
	 * regardless of importance and overrides (reminders cannot be disabled).
	 */
	async remindAccepters(taskId: number, text: string): Promise<void> {
		const accepters = await this.db
			.select({ volunteerId: taskAssignees.volunteerId })
			.from(taskAssignees)
			.where(eq(taskAssignees.taskId, taskId));
		for (const { volunteerId } of accepters) await this.enqueueNotification(volunteerId, text);
	}

	// --- notification preferences (Robotyaga §8/§9) ---

	/** Registry rows for follow UIs and id↔name display (§8). */
	async listTags(): Promise<Tag[]> {
		const rows = await this.db.select().from(tags).orderBy(tags.name);
		return rows.map((r) => ({
			id: r.id,
			name: r.name,
			scopeKind: r.scopeKind,
			scopeId: r.scopeId
		}));
	}

	/** My current overrides (§9); absence = the urgent-only default. */
	async listMyOverrides(volunteerId: number): Promise<NotificationOverride[]> {
		const rows = await this.db
			.select()
			.from(notificationOverrides)
			.where(eq(notificationOverrides.memberId, volunteerId))
			.orderBy(notificationOverrides.scopeKind, notificationOverrides.scopeId);
		return rows.map((r) => ({
			scopeKind: r.scopeKind,
			scopeId: r.scopeId,
			mode: r.mode
		}));
	}

	/**
	 * Sets (`all`/`none`) or clears (mode = null) MY override for one scope —
	 * a personal preference, so no role gate (§9). Tags are targeted by NAME
	 * against the **global** registry row: follow auto-creates it (following a
	 * tag is its first use — D4/D17: scoped tags still need their scope's
	 * admin, but a plain notification preference never should).
	 */
	async setNotificationOverride(
		input: {
			scopeKind: 'department' | 'project' | 'tag';
			scopeId?: number | null;
			tag?: string | null;
		},
		mode: 'all' | 'none' | null,
		volunteerId: number
	): Promise<NotificationOverride[]> {
		let scopeId: number;
		if (input.scopeKind === 'tag') {
			const name = (input.tag ?? '').trim();
			if (!name) throw new ServiceError('invalid_target', 'Eticheta lipsește');
			let [row] = await this.db
				.select({ id: tags.id })
				.from(tags)
				.where(and(eq(tags.name, name), eq(tags.scopeKind, 'global'), eq(tags.scopeId, 0)));
			if (!row) {
				if (mode === null) return this.listMyOverrides(volunteerId); // unknown tag: no-op
				const [inserted] = await this.db
					.insert(tags)
					.values({ name, scopeKind: 'global', scopeId: 0 })
					.onConflictDoNothing()
					.returning();
				if (inserted) {
					row = inserted;
				} else {
					// lost a race with a concurrent follow — reuse the winner's row
					[row] = await this.db
						.select({ id: tags.id })
						.from(tags)
						.where(and(eq(tags.name, name), eq(tags.scopeKind, 'global'), eq(tags.scopeId, 0)));
				}
			}
			if (!row) throw new ServiceError('invalid_target', `Eticheta «${name}» nu a putut fi creată`);
			scopeId = row.id;
		} else {
			if (input.scopeId == null)
				throw new ServiceError('invalid_target', 'Alege scopul notificării');
			if (input.scopeKind === 'department') {
				const [d] = await this.db
					.select({ id: departments.id })
					.from(departments)
					.where(eq(departments.id, input.scopeId));
				if (!d)
					throw new ServiceError(
						'department_not_found',
						`Departamentul ${input.scopeId} nu există`
					);
			} else {
				const p = await this.getProject(input.scopeId);
				if (!p) throw new ServiceError('project_not_found', `Proiectul ${input.scopeId} nu există`);
			}
			scopeId = input.scopeId;
		}

		if (mode === null) {
			await this.db
				.delete(notificationOverrides)
				.where(
					and(
						eq(notificationOverrides.memberId, volunteerId),
						eq(notificationOverrides.scopeKind, input.scopeKind),
						eq(notificationOverrides.scopeId, scopeId)
					)
				);
		} else {
			await this.db
				.insert(notificationOverrides)
				.values({
					memberId: volunteerId,
					scopeKind: input.scopeKind,
					scopeId,
					mode
				})
				.onConflictDoUpdate({
					target: [
						notificationOverrides.memberId,
						notificationOverrides.scopeKind,
						notificationOverrides.scopeId
					],
					set: { mode }
				});
		}
		return this.listMyOverrides(volunteerId);
	}

	// --- tag governance (Robotyaga §8, D17) ---

	/** Registry rows with scope titles + follower counts (governance page). */
	async listTagsWithStats(): Promise<TagStats[]> {
		const [rows, followRows, depts, projs] = await Promise.all([
			this.db.select().from(tags).orderBy(tags.name),
			this.db
				.select()
				.from(notificationOverrides)
				.where(eq(notificationOverrides.scopeKind, 'tag')),
			this.db.select({ id: departments.id, name: departments.name }).from(departments),
			this.db.select({ id: projects.id, title: projects.title }).from(projects)
		]);
		const deptNames = new Map(depts.map((d) => [d.id, d.name]));
		const projNames = new Map(projs.map((p) => [p.id, p.title]));
		const counts = new Map<number, number>();
		for (const o of followRows) counts.set(o.scopeId, (counts.get(o.scopeId) ?? 0) + 1);
		return rows.map((r) => ({
			...r,
			scopeName:
				r.scopeKind === 'department'
					? (deptNames.get(r.scopeId) ?? null)
					: r.scopeKind === 'project'
						? (projNames.get(r.scopeId) ?? null)
						: null,
			followers: counts.get(r.id) ?? 0
		}));
	}

	/** The scopes THIS actor may create tags in (engine `canCreateTag`). */
	async creatableTagScopes(actorId: number): Promise<TagScopeOption[]> {
		const actor = await this.loadActorContext(actorId);
		if (!actor) return [];
		const out: TagScopeOption[] = [];
		if (canCreateTag(actor, { kind: 'global', id: 0 }))
			out.push({ value: 'global', label: 'Global' });
		const [depts, projects] = await Promise.all([this.listDepartments(), this.listProjects()]);
		for (const d of depts) {
			if (canCreateTag(actor, { kind: 'department', id: d.id }))
				out.push({ value: `department:${d.id}`, label: `Departament: ${d.name}` });
		}
		for (const p of projects) {
			if (p.status !== 'active') continue;
			const ref = await this.loadProjectRef(p.id);
			if (canCreateTag(actor, { kind: 'project', id: p.id }, ref))
				out.push({ value: `project:${p.id}`, label: `Proiect: ${p.title}` });
		}
		return out;
	}

	/**
	 * Creates a registry tag (D17): engine-gated — global for any admin,
	 * department tags for that dept own admins, project tags for its
	 * lead/linked admins — and unique per (scope, name).
	 */
	async createTag(
		input: {
			name: string;
			scopeKind: 'global' | 'department' | 'project';
			scopeId?: number | null;
		},
		actorId: number
	): Promise<Tag> {
		const actor = await this.loadActorContext(actorId);
		if (!actor) throw new ServiceError('forbidden', 'Contul nu există');
		const name = input.name.trim();
		if (!name) throw new ServiceError('invalid_target', 'Numele etichetei lipsește');

		let scopeId = 0;
		let projectRef: ProjectRef | undefined;
		if (input.scopeKind === 'department') {
			if (input.scopeId == null) throw new ServiceError('invalid_target', 'Alege departamentul');
			const [d] = await this.db
				.select({ id: departments.id })
				.from(departments)
				.where(eq(departments.id, input.scopeId));
			if (!d)
				throw new ServiceError('department_not_found', `Departamentul ${input.scopeId} nu există`);
			scopeId = input.scopeId;
		} else if (input.scopeKind === 'project') {
			if (input.scopeId == null) throw new ServiceError('invalid_target', 'Alege proiectul');
			const p = await this.getProject(input.scopeId);
			if (!p) throw new ServiceError('project_not_found', `Proiectul ${input.scopeId} nu există`);
			if (p.status !== 'active')
				throw new ServiceError(
					'project_archived',
					'Proiectul e arhivat — eticheta nu îl poate ținti'
				);
			scopeId = input.scopeId;
			projectRef = await this.loadProjectRef(p.id);
		}
		if (!canCreateTag(actor, { kind: input.scopeKind, id: scopeId }, projectRef))
			throw new ServiceError('forbidden', 'Nu poți crea etichete pentru acest scop');

		const [dup] = await this.db
			.select({ id: tags.id })
			.from(tags)
			.where(
				and(eq(tags.name, name), eq(tags.scopeKind, input.scopeKind), eq(tags.scopeId, scopeId))
			);
		if (dup) throw new ServiceError('tag_exists', `Eticheta «${name}» există deja pentru acest scop`); // prettier-ignore

		const [row] = await this.db
			.insert(tags)
			.values({ name, scopeKind: input.scopeKind, scopeId })
			.returning();
		return {
			id: row.id,
			name: row.name,
			scopeKind: row.scopeKind,
			scopeId: row.scopeId
		};
	}

	/**
	 * D17 (task side): when an OWNER/ADMIN's task write introduces tag names,
	 * they land in the global registry — "auto-create on first use". Scoped
	 * taskmasters never populate the registry: their tags deliver by name but
	 * stay unfollowable until an admin (or the governance page) registers them.
	 */
	private async ensureGlobalTags(names: string[], actorId: number | undefined): Promise<void> {
		if (actorId === undefined || names.length === 0) return;
		const actor = await this.loadActorContext(actorId);
		if (!actor || !canCreateTag(actor, { kind: 'global', id: 0 })) return;
		for (const name of names) {
			await this.db
				.insert(tags)
				.values({ name, scopeKind: 'global', scopeId: 0 })
				.onConflictDoNothing();
		}
	}

	/** Queues "task got an assignee" to every follower except the assignee and actor. */
	private async notifyProjectTaskAssigned(
		task: Task,
		assigneeId: number,
		actorId?: number
	): Promise<void> {
		if (!task.projectId) return;
		const project = await this.getProject(task.projectId);
		if (!project) return;
		const who = await this.getVolunteer(assigneeId);
		const name = who ? volunteerName(who) : `#${assigneeId}`;
		const followers = await this.db
			.select({ volunteerId: projectMembers.memberId })
			.from(projectMembers)
			.where(eq(projectMembers.projectId, task.projectId));
		const text = `👤 ${name} lucrează la #${task.id} ${task.title} (din «${project.title}»)`;
		for (const { volunteerId } of followers) {
			if (volunteerId === assigneeId || volunteerId === actorId) continue;
			await this.enqueueNotification(volunteerId, text);
		}
	}

	/** Queues "volunteer walked away" to every follower except the refuser. */
	private async notifyProjectTaskRefused(task: Task, refuserId: number): Promise<void> {
		if (!task.projectId) return;
		const project = await this.getProject(task.projectId);
		if (!project) return;
		const who = await this.getVolunteer(refuserId);
		const name = who ? volunteerName(who) : `#${refuserId}`;
		const followers = await this.db
			.select({ volunteerId: projectMembers.memberId })
			.from(projectMembers)
			.where(eq(projectMembers.projectId, task.projectId));
		const text = `↩ ${name} a renunțat la #${task.id} ${task.title} (din «${project.title}»)`;
		for (const { volunteerId: followerId } of followers) {
			if (followerId === refuserId) continue;
			await this.enqueueNotification(followerId, text);
		}
	}

	/**
	 * Fallback audience for web-created tasks (no group, no project): the
	 * admins who staff them. Fires only when the task is available again.
	 */
	private async notifyAdminsTaskAvailable(task: Task, refuserId: number): Promise<void> {
		const admins = await this.db
			.select({ id: volunteers.id })
			.from(volunteers)
			.where(inArray(volunteers.role, ['owner', 'administrator']));
		const text = `🔄 Sarcina #${task.id} «${task.title}» e din nou disponibilă.`;
		for (const { id } of admins) {
			if (id === refuserId) continue;
			await this.enqueueNotification(id, text);
		}
	}

	/** Pending outbox rows with the Telegram ids needed to deliver them. */
	async pendingNotifications(): Promise<
		{ id: number; volunteerId: number; telegramId: number; text: string }[]
	> {
		const rows = await this.db
			.select({
				id: notifications.id,
				volunteerId: notifications.volunteerId,
				telegramId: volunteers.telegramId,
				text: notifications.text
			})
			.from(notifications)
			.innerJoin(volunteers, eq(notifications.volunteerId, volunteers.id))
			.where(sql`${notifications.sentAt} IS NULL AND ${volunteers.telegramId} IS NOT NULL`)
			.orderBy(notifications.id)
			.limit(20);
		return rows.filter((r): r is typeof r & { telegramId: number } => r.telegramId !== null);
	}

	async markNotificationsSent(ids: number[]): Promise<void> {
		if (ids.length === 0) return;
		await this.db
			.update(notifications)
			.set({ sentAt: new Date().toISOString() })
			.where(inArray(notifications.id, ids));
	}

	/** In-app notification log (latest first), regardless of delivery state. */
	async listNotifications(volunteerId: number): Promise<AppNotification[]> {
		const rows = await this.db
			.select()
			.from(notifications)
			.where(eq(notifications.volunteerId, volunteerId))
			.orderBy(desc(notifications.id))
			.limit(20);
		return rows.map((r) => ({
			id: r.id,
			volunteerId: r.volunteerId,
			text: r.text,
			sentAt: toNullableDate(r.sentAt),
			createdAt: toDate(r.createdAt).toISOString()
		}));
	}

	/** Lists a project's members (the board's staffing/preassign pool).
	 * Legacy name kept for the API route; rows come from project_members
	 * since the membership switch (D15). */
	async listProjectFollowers(projectId: number): Promise<Volunteer[]> {
		const rows = await this.db
			.select({ volunteer: volunteers })
			.from(projectMembers)
			.innerJoin(volunteers, eq(projectMembers.memberId, volunteers.id))
			.where(eq(projectMembers.projectId, projectId))
			.orderBy(volunteers.id);
		return rows.map((r) => toVolunteer(r.volunteer));
	}

	/** Project leads (§7) — who controls and staffs the project. */
	async listProjectLeads(projectId: number): Promise<Volunteer[]> {
		const rows = await this.db
			.select({ volunteer: volunteers })
			.from(projectLeads)
			.innerJoin(volunteers, eq(projectLeads.memberId, volunteers.id))
			.where(eq(projectLeads.projectId, projectId))
			.orderBy(volunteers.id);
		return rows.map((r) => toVolunteer(r.volunteer));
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

	// --- chats & roster ---

	/** Validates a project reference used as a group default: must exist and
	 * not be archived. */
	private async assertDefaultProject(projectId: number): Promise<void> {
		const project = await this.getProject(projectId);
		if (!project) throw new ServiceError('project_not_found', `Proiectul ${projectId} nu există`);
		if (project.status !== 'active')
			throw new ServiceError(
				'project_archived',
				`Proiectul ${projectId} e arhivat și nu poate fi implicit`
			);
	}

	/** Registers (or updates) a Telegram group in the DB, keyed by chat id. */
	async registerGroup(input: {
		chatId: number;
		title?: string | null;
		department?: string | null;
		defaultTags?: string | null;
		defaultProjectId?: number | null;
	}): Promise<Group> {
		if (input.defaultProjectId != null) await this.assertDefaultProject(input.defaultProjectId);
		const [row] = await this.db
			.insert(chats)
			.values({
				chatId: input.chatId,
				title: input.title ?? null,
				department: input.department ?? null,
				defaultTags: input.defaultTags ?? null,
				defaultProjectId: input.defaultProjectId ?? null
			})
			.onConflictDoUpdate({
				target: chats.chatId,
				set: {
					title: sql`coalesce(excluded.title, ${chats.title})`,
					department: sql`coalesce(excluded.department, ${chats.department})`,
					defaultTags: sql`coalesce(excluded.default_tags, ${chats.defaultTags})`,
					defaultProjectId: sql`coalesce(excluded.default_project_id, ${chats.defaultProjectId})`
				}
			})
			.returning();
		return toGroup(row);
	}

	async listGroups(): Promise<Group[]> {
		const rows = await this.db.select().from(chats).orderBy(chats.id);
		return rows.map(toGroup);
	}

	async getGroupByChatId(chatId: number): Promise<Group | null> {
		const [row] = await this.db.select().from(chats).where(eq(chats.chatId, chatId));
		return row ? toGroup(row) : null;
	}

	async getGroup(id: number): Promise<Group | null> {
		const [row] = await this.db.select().from(chats).where(eq(chats.id, id));
		return row ? toGroup(row) : null;
	}

	async updateGroup(
		id: number,
		patch: {
			department?: string | null;
			defaultTags?: string | null;
			defaultProjectId?: number | null;
			linkKind?: ChatLinkKind;
			linkId?: number | null;
		}
	): Promise<Group> {
		if (patch.defaultProjectId != null) await this.assertDefaultProject(patch.defaultProjectId);

		// Level binding (§10): resolve and validate the target first —
		// org keeps the single-organisation id, dept/project must exist
		// (and projects must be active — archived ones take no new tasks).
		let link: { kind: ChatLinkKind; id: number } | null = null;
		if (patch.linkKind !== undefined) {
			if (patch.linkKind === 'org') {
				link = { kind: 'org', id: 1 };
			} else if (patch.linkKind === 'department') {
				if (patch.linkId == null)
					throw new ServiceError('department_not_found', 'Alege un departament');
				const [dept] = await this.db
					.select({ id: departments.id })
					.from(departments)
					.where(eq(departments.id, patch.linkId));
				if (!dept)
					throw new ServiceError('department_not_found', `Departamentul ${patch.linkId} nu există`);
				link = { kind: 'department', id: dept.id };
			} else {
				if (patch.linkId == null) throw new ServiceError('project_not_found', 'Alege un proiect');
				const project = await this.getProject(patch.linkId);
				if (!project)
					throw new ServiceError('project_not_found', `Proiectul ${patch.linkId} nu există`);
				if (project.status !== 'active')
					throw new ServiceError('project_archived', 'Proiectul e arhivat și nu poate fi legat');
				link = { kind: 'project', id: project.id };
			}
		}

		const [row] = await this.db
			.update(chats)
			.set({
				department: patch.department === undefined ? undefined : patch.department,
				defaultTags: patch.defaultTags === undefined ? undefined : patch.defaultTags,
				defaultProjectId: patch.defaultProjectId === undefined ? undefined : patch.defaultProjectId,
				linkKind: link === null ? undefined : link.kind,
				linkId: link === null ? undefined : link.id
			})
			.where(eq(chats.id, id))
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
