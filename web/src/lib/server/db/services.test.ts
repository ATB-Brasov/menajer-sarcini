import { beforeEach, describe, expect, it } from 'vitest';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import * as schema from './schema';
import { runMigrations } from './migrate';
import { ServiceError, TaskService } from '../core/services';

describe('TaskService', () => {
	let service: TaskService;
	let dbUrl: string;

	beforeEach(async () => {
		dbUrl = `file:${process.cwd()}/../../tmp/opencode/atbot-test-${Date.now()}-${Math.random().toString(36).slice(2)}.db`;
		await runMigrations(dbUrl);
		const client = createClient({ url: dbUrl });
		service = new TaskService(drizzle(client, { schema }));
	});

	it('creates a task with defaults', async () => {
		const task = await service.createTask('Cumpărături');
		expect(task.id).toBeGreaterThan(0);
		expect(task.title).toBe('Cumpărături');
		expect(task.status).toBe('idle');
		expect(task.points).toBe(1);
		expect(task.assigneeId).toBeNull();
	});

	it('lists tasks in id order', async () => {
		await service.createTask('a');
		await service.createTask('b');
		const tasks = await service.listTasks();
		expect(tasks.map((t) => t.title)).toEqual(['a', 'b']);
	});

	it('records the creating group on tasks and resolves its title', async () => {
		await service.registerGroup({ chatId: -100123, title: 'Echipa 1' });
		const fromChat = await service.createTask('din grup', 1, undefined, null, -100123);
		const fromWeb = await service.createTask('din web');
		expect(fromChat.groupChatId).toBe(-100123);
		expect(fromWeb.groupChatId).toBeNull();

		const listed = await service.listTasks();
		const byTitle = new Map(listed.map((t) => [t.title, t]));
		expect(byTitle.get('din grup')?.groupTitle).toBe('Echipa 1');
		expect(byTitle.get('din web')?.groupTitle).toBeNull();
	});

	it('computes the dashboard summary in one pass', async () => {
		const v = await service.upsertVolunteer({ telegramId: 42 });
		const other = await service.upsertVolunteer({ telegramId: 43 });
		const t1 = await service.createTask('a', 2);
		const t2 = await service.createTask('b');
		const t3 = await service.createTask('c');
		await service.acceptTask(t1.id, v.id);
		await service.acceptTask(t2.id, v.id);
		await service.finishTask(t1.id, v.id);
		await service.acceptTask(t3.id, other.id);

		// personal ratio: my finished (1) / my assigned non-canceled (2: t1, t2);
		// other people's tasks don't count into my totals
		expect(await service.getDashboardSummary(v.id)).toEqual({
			finished: 1,
			total: 2,
			inProgress: 1
		});
		expect(await service.getDashboardSummary(999)).toEqual({
			finished: 0,
			total: 0,
			inProgress: 0
		});

		// listTasksForVolunteer returns both payloads together
		const { tasks, summary } = await service.listTasksForVolunteer(v.id);
		expect(tasks).toHaveLength(3);
		expect(summary.inProgress).toBe(1);
		expect(await service.getTask(t3.id)).not.toBeNull();
	});

	it('accepts an idle task and records the assignee', async () => {
		const v = await service.upsertVolunteer({ telegramId: 42 });
		const task = await service.createTask('Curățenie');
		const accepted = await service.acceptTask(task.id, v.id);
		expect(accepted.status).toBe('working');
		expect(accepted.assigneeId).toBe(v.id);
		expect(accepted.startedAt).not.toBeNull();
	});

	it('refuses to accept a task that is not idle', async () => {
		const v = await service.upsertVolunteer({ telegramId: 42 });
		const w = await service.upsertVolunteer({ telegramId: 43 });
		const task = await service.createTask('Curățenie');
		await service.acceptTask(task.id, v.id);
		await expect(service.acceptTask(task.id, w.id)).rejects.toMatchObject({
			code: 'task_not_idle'
		} satisfies Partial<ServiceError>);
	});

	it('refuses to accept a missing task', async () => {
		const v = await service.upsertVolunteer({ telegramId: 42 });
		await expect(service.acceptTask(999, v.id)).rejects.toMatchObject({
			code: 'task_not_found'
		} satisfies Partial<ServiceError>);
	});

	it('finishes a working task, awards points to the assignee', async () => {
		const v = await service.upsertVolunteer({ telegramId: 42 });
		const task = await service.createTask('Plimbare câine', 3);
		await service.acceptTask(task.id, v.id);
		const finished = await service.finishTask(task.id, v.id);
		expect(finished.status).toBe('finished');
		expect(finished.finishedAt).not.toBeNull();
		expect(await service.getPoints(v.id)).toBe(3);
	});

	it('stacks points across multiple finished tasks', async () => {
		const v = await service.upsertVolunteer({ telegramId: 7 });
		const t1 = await service.createTask('a', 2);
		const t2 = await service.createTask('b', 5);
		await service.acceptTask(t1.id, v.id);
		await service.acceptTask(t2.id, v.id);
		await service.finishTask(t1.id, v.id);
		await service.finishTask(t2.id, v.id);
		expect(await service.getPoints(v.id)).toBe(7);
	});

	it('refuses finishing by a non-assignee', async () => {
		const a = await service.upsertVolunteer({ telegramId: 42 });
		const b = await service.upsertVolunteer({ telegramId: 43 });
		const task = await service.createTask('x');
		await service.acceptTask(task.id, a.id);
		await expect(service.finishTask(task.id, b.id)).rejects.toMatchObject({
			code: 'not_assignee'
		} satisfies Partial<ServiceError>);
	});

	it('refuses finishing a task that is not working', async () => {
		const v = await service.upsertVolunteer({ telegramId: 42 });
		const task = await service.createTask('x');
		await expect(service.finishTask(task.id, v.id)).rejects.toMatchObject({
			code: 'task_not_working'
		} satisfies Partial<ServiceError>);
	});

	it('adds notes and returns them with the task', async () => {
		const a = await service.upsertVolunteer({ telegramId: 42, firstName: 'Ana' });
		const task = await service.createTask('y');
		await service.addNote(task.id, a.id, 'primul comentariu');
		await service.addNote(task.id, null, 'al doilea');
		const withNotes = await service.getTask(task.id);
		expect(withNotes?.notes).toHaveLength(2);
		expect(withNotes?.notes[0].text).toBe('primul comentariu');
	});

	it('refuses notes on missing tasks', async () => {
		await expect(service.addNote(999, null, 'text')).rejects.toMatchObject({
			code: 'task_not_found'
		} satisfies Partial<ServiceError>);
	});

	it('returns null for missing tasks on getTask', async () => {
		expect(await service.getTask(999)).toBeNull();
	});
});

describe('volunteers & roles', () => {
	let service: TaskService;
	let dbUrl: string;

	beforeEach(async () => {
		dbUrl = `file:${process.cwd()}/../../tmp/opencode/atbot-test-${Date.now()}-${Math.random().toString(36).slice(2)}.db`;
		await runMigrations(dbUrl);
		const client = createClient({ url: dbUrl });
		service = new TaskService(drizzle(client, { schema }));
	});

	it('upserts a volunteer and refreshes names without clobbering role/points', async () => {
		await service.upsertVolunteer({ telegramId: 42, firstName: 'Ana' });
		await service.bootstrapOwner(42);
		await service.upsertVolunteer({ telegramId: 42, firstName: 'Anca', username: 'anca' });

		const byId = await service.getVolunteerByTelegramId(42);
		expect(byId).not.toBeNull();
		expect(byId?.firstName).toBe('Anca');
		expect(byId?.username).toBe('anca');
		expect(byId?.role).toBe('owner');

		const byInternal = await service.getVolunteer(byId!.id);
		expect(byInternal?.id).toBe(byId?.id);
	});

	it('bootstraps the owner idempotently', async () => {
		await service.bootstrapOwner(1);
		await service.bootstrapOwner(1);
		const v = await service.getVolunteerByTelegramId(1);
		expect(v).not.toBeNull();
		expect(v?.role).toBe('owner');
	});

	it('forbids volunteers from creating tasks', async () => {
		const v = await service.upsertVolunteer({ telegramId: 42, firstName: 'Ana' });
		await expect(service.createTask('x', 1, v.id)).rejects.toMatchObject({
			code: 'forbidden'
		} satisfies Partial<ServiceError>);
	});

	it('allows admins to create tasks', async () => {
		const owner = await service.upsertVolunteer({ telegramId: 1 });
		await service.bootstrapOwner(1);
		const task = await service.createTask('x', 1, owner.id);
		expect(task.id).toBeGreaterThan(0);
	});

	it('admins promote volunteers and demote admins', async () => {
		await service.bootstrapOwner(1);
		const dan = await service.upsertVolunteer({ telegramId: 2, firstName: 'Dan' });

		const admin = await service.setRole(
			dan.id,
			'admin',
			(await service.getVolunteerByTelegramId(1))!.id
		);
		expect(admin.role).toBe('admin');

		const eva = await service.upsertVolunteer({ telegramId: 3, firstName: 'Eva' });
		const promoted = await service.setRole(eva.id, 'admin', admin.id);
		expect(promoted.role).toBe('admin');

		const demoted = await service.setRole(eva.id, 'volunteer', admin.id);
		expect(demoted.role).toBe('volunteer');
	});

	it('admins cannot modify owners', async () => {
		await service.bootstrapOwner(1);
		const dan = await service.upsertVolunteer({ telegramId: 2, firstName: 'Dan' });
		const ownerId = (await service.getVolunteerByTelegramId(1))!.id;
		const admin = await service.setRole(dan.id, 'admin', ownerId);
		await expect(service.setRole(ownerId, 'volunteer', admin.id)).rejects.toMatchObject({
			code: 'forbidden'
		} satisfies Partial<ServiceError>);
	});

	it('the last owner cannot be demoted', async () => {
		await service.bootstrapOwner(1);
		const ownerId = (await service.getVolunteerByTelegramId(1))!.id;
		await expect(service.setRole(ownerId, 'volunteer', ownerId)).rejects.toMatchObject({
			code: 'forbidden'
		} satisfies Partial<ServiceError>);
	});

	it('volunteers cannot change roles', async () => {
		const dan = await service.upsertVolunteer({ telegramId: 2, firstName: 'Dan' });
		await expect(service.setRole(dan.id, 'admin', dan.id)).rejects.toMatchObject({
			code: 'forbidden'
		} satisfies Partial<ServiceError>);
	});

	it('cancel: assignee can cancel own task, others cannot, admins can', async () => {
		await service.bootstrapOwner(1);
		const ownerId = (await service.getVolunteerByTelegramId(1))!.id;
		const task = await service.createTask('x', 1, ownerId);
		const ana = await service.upsertVolunteer({ telegramId: 42, firstName: 'Ana' });
		const radu = await service.upsertVolunteer({ telegramId: 43, firstName: 'Radu' });
		await service.acceptTask(task.id, ana.id);

		await expect(service.setStatus(task.id, 'canceled', radu.id)).rejects.toMatchObject({
			code: 'forbidden'
		} satisfies Partial<ServiceError>);

		const canceled = await service.setStatus(task.id, 'canceled', ana.id);
		expect(canceled.status).toBe('canceled');
	});

	it('admins can cancel any working task', async () => {
		await service.bootstrapOwner(1);
		const ownerId = (await service.getVolunteerByTelegramId(1))!.id;
		const task = await service.createTask('x', 1, ownerId);
		const ana = await service.upsertVolunteer({ telegramId: 42, firstName: 'Ana' });
		await service.acceptTask(task.id, ana.id);
		const canceled = await service.setStatus(task.id, 'canceled', ownerId);
		expect(canceled.status).toBe('canceled');
	});

	it('creates tasks with a description', async () => {
		await service.bootstrapOwner(1);
		const ownerId = (await service.getVolunteerByTelegramId(1))!.id;
		const task = await service.createTask('Titlu', 1, ownerId, 'Descriere lungă');
		expect(task.description).toBe('Descriere lungă');
		const fetched = await service.getTask(task.id);
		expect(fetched?.description).toBe('Descriere lungă');
	});

	it('admins edit tasks, volunteers do not', async () => {
		await service.bootstrapOwner(1);
		const ownerId = (await service.getVolunteerByTelegramId(1))!.id;
		const ana = await service.upsertVolunteer({ telegramId: 42, firstName: 'Ana' });
		const task = await service.createTask('vechi', 1, ownerId, 'desc veche');

		const updated = await service.updateTask(task.id, ownerId, {
			title: 'nou',
			description: 'desc nouă',
			points: 5
		});
		expect(updated.title).toBe('nou');
		expect(updated.description).toBe('desc nouă');
		expect(updated.points).toBe(5);

		await expect(service.updateTask(task.id, ana.id, { title: 'hack' })).rejects.toMatchObject({
			code: 'forbidden'
		} satisfies Partial<ServiceError>);

		await expect(service.updateTask(999, ownerId, { title: 'x' })).rejects.toMatchObject({
			code: 'task_not_found'
		} satisfies Partial<ServiceError>);
	});
});

describe('accounts', () => {
	let service: TaskService;
	let dbUrl: string;

	beforeEach(async () => {
		dbUrl = `file:${process.cwd()}/../../tmp/opencode/atbot-test-${Date.now()}-${Math.random().toString(36).slice(2)}.db`;
		await runMigrations(dbUrl);
		const client = createClient({ url: dbUrl });
		service = new TaskService(drizzle(client, { schema }));
	});

	it('creates an account with a temp password and forces a change', async () => {
		const { volunteer, tempPassword } = await service.createAccount({
			email: 'ana@example.com',
			firstName: 'Ana'
		});
		expect(volunteer.id).toBeGreaterThan(0);
		expect(volunteer.email).toBe('ana@example.com');
		expect(volunteer.mustSetPassword).toBe(true);
		expect(volunteer.hasPassword).toBe(true);
		expect(volunteer.telegramId).toBeNull();
		expect(tempPassword.length).toBeGreaterThan(0);

		// temp password logs in; wrong password does not
		const logged = await service.verifyLogin('ANA@example.com', tempPassword);
		expect(logged.id).toBe(volunteer.id);
		await expect(service.verifyLogin('ana@example.com', 'wrong')).rejects.toMatchObject({
			code: 'invalid_credentials'
		} satisfies Partial<ServiceError>);
	});

	it('unknown identifiers fail like wrong passwords', async () => {
		await expect(service.verifyLogin('nobody@example.com', 'whatever')).rejects.toMatchObject({
			code: 'invalid_credentials'
		} satisfies Partial<ServiceError>);
	});

	it('rejects duplicate emails', async () => {
		await service.createAccount({ email: 'ana@example.com' });
		await expect(service.createAccount({ email: 'ana@example.com' })).rejects.toMatchObject({
			code: 'email_taken'
		} satisfies Partial<ServiceError>);
	});

	it('changes the password only with the current one (temp flow)', async () => {
		const { volunteer, tempPassword } = await service.createAccount({ email: 'ana@example.com' });

		await expect(service.setPassword(volunteer.id, 'newpass123', 'wrongold')).rejects.toMatchObject(
			{
				code: 'invalid_password'
			} satisfies Partial<ServiceError>
		);

		await service.setPassword(volunteer.id, 'newpass123', tempPassword);
		const after = await service.getVolunteer(volunteer.id);
		expect(after?.mustSetPassword).toBe(false);

		// old temp no longer works, new one does
		await expect(service.verifyLogin('ana@example.com', tempPassword)).rejects.toMatchObject({
			code: 'invalid_credentials'
		} satisfies Partial<ServiceError>);
		expect((await service.verifyLogin('ana@example.com', 'newpass123')).id).toBe(volunteer.id);
	});

	it('rejects short new passwords', async () => {
		const { volunteer } = await service.createAccount({ email: 'ana@example.com' });
		await expect(service.setPassword(volunteer.id, 'short')).rejects.toMatchObject({
			code: 'invalid_password'
		} satisfies Partial<ServiceError>);
	});

	it('a Telegram-only account can set a password without a current one', async () => {
		const v = await service.upsertVolunteer({ telegramId: 42 });
		expect(v.hasPassword).toBe(false);
		await service.setPassword(v.id, 'newpass123');
		expect((await service.getVolunteer(v.id))?.hasPassword).toBe(true);
	});

	it('links a Telegram identity, rejecting already-linked ones', async () => {
		const v = await service.upsertVolunteer({ telegramId: 42 });
		const w = await service.upsertVolunteer({ telegramId: 43 });

		const linked = await service.linkTelegram(v.id, 99);
		expect(linked.telegramId).toBe(99);

		await expect(service.linkTelegram(w.id, 99)).rejects.toMatchObject({
			code: 'already_linked'
		} satisfies Partial<ServiceError>);

		// linking the same id to the same account stays fine (idempotent)
		await expect(service.linkTelegram(v.id, 99)).resolves.not.toThrow();
	});

	it('disabled accounts cannot log in', async () => {
		const { volunteer, tempPassword } = await service.createAccount({ email: 'ana@example.com' });
		const owner = await service.upsertVolunteer({ telegramId: 1 });
		await service.bootstrapOwner(1);

		await service.setActive(volunteer.id, false, owner.id);
		await expect(service.verifyLogin('ana@example.com', tempPassword)).rejects.toMatchObject({
			code: 'account_disabled'
		} satisfies Partial<ServiceError>);
	});

	it('setActive guards: only admins, owners untouchable, last owner kept', async () => {
		await service.bootstrapOwner(1);
		const ownerId = (await service.getVolunteerByTelegramId(1))!.id;
		const dan = await service.upsertVolunteer({ telegramId: 2 });

		// volunteer cannot
		await expect(service.setActive(dan.id, false, dan.id)).rejects.toMatchObject({
			code: 'forbidden'
		} satisfies Partial<ServiceError>);

		// owner can disable a volunteer
		await service.setActive(dan.id, false, ownerId);
		expect((await service.getVolunteer(dan.id))?.active).toBe(false);

		// admin cannot touch owner
		const admin = await service.setRole(dan.id, 'admin', ownerId);
		await expect(service.setActive(ownerId, false, admin.id)).rejects.toMatchObject({
			code: 'forbidden'
		} satisfies Partial<ServiceError>);

		// last owner cannot disable themselves
		await expect(service.setActive(ownerId, false, ownerId)).rejects.toMatchObject({
			code: 'forbidden'
		} satisfies Partial<ServiceError>);
	});

	it('deactivating an account revokes its sessions', async () => {
		const v = await service.upsertVolunteer({ telegramId: 42 });
		const { token } = await service.createSession(v.id);
		expect(await service.resolveSession(token)).not.toBeNull();

		const owner = await service.upsertVolunteer({ telegramId: 1 });
		await service.bootstrapOwner(1);
		await service.setActive(v.id, false, owner.id);

		expect(await service.resolveSession(token)).toBeNull();
	});
});

describe('sessions', () => {
	let service: TaskService;
	let dbUrl: string;

	beforeEach(async () => {
		dbUrl = `file:${process.cwd()}/../../tmp/opencode/atbot-test-${Date.now()}-${Math.random().toString(36).slice(2)}.db`;
		await runMigrations(dbUrl);
		const client = createClient({ url: dbUrl });
		service = new TaskService(drizzle(client, { schema }));
	});

	it('resolves a valid session to its volunteer', async () => {
		const v = await service.upsertVolunteer({ telegramId: 42, firstName: 'Ana' });
		const { token } = await service.createSession(v.id);
		const volunteer = await service.resolveSession(token);
		expect(volunteer?.id).toBe(v.id);
		expect(volunteer?.firstName).toBe('Ana');
	});

	it('does not persist the raw token', async () => {
		const v = await service.upsertVolunteer({ telegramId: 42 });
		const { token } = await service.createSession(v.id);
		expect(await service.resolveSession('not-a-real-token')).toBeNull();
		expect(await service.resolveSession(token)).not.toBeNull();
	});

	it('rejects expired sessions', async () => {
		const v = await service.upsertVolunteer({ telegramId: 42 });
		const { token } = await service.createSession(v.id, -1000);
		expect(await service.resolveSession(token)).toBeNull();
	});

	it('deletes a session on logout', async () => {
		const v = await service.upsertVolunteer({ telegramId: 42 });
		const { token } = await service.createSession(v.id);
		await service.deleteSession(token);
		expect(await service.resolveSession(token)).toBeNull();
	});
});

describe('groups & roster', () => {
	let service: TaskService;
	let dbUrl: string;

	beforeEach(async () => {
		dbUrl = `file:${process.cwd()}/../../tmp/opencode/atbot-test-${Date.now()}-${Math.random().toString(36).slice(2)}.db`;
		await runMigrations(dbUrl);
		const client = createClient({ url: dbUrl });
		service = new TaskService(drizzle(client, { schema }));
	});

	it('registers a group once and refreshes its title idempotently', async () => {
		const g1 = await service.registerGroup({ chatId: -100123, title: 'Echipa 1' });
		const g2 = await service.registerGroup({ chatId: -100123, title: 'Echipa Nouă' });
		expect(g2.id).toBe(g1.id);
		expect(g2.title).toBe('Echipa Nouă');

		const found = await service.getGroupByChatId(-100123);
		expect(found?.id).toBe(g1.id);
		expect((await service.getGroup(g1.id))?.chatId).toBe(-100123);
	});

	it('keeps the stored title when re-registering without one', async () => {
		await service.registerGroup({ chatId: -100123, title: 'Echipa 1' });
		const updated = await service.registerGroup({ chatId: -100123 });
		expect(updated.title).toBe('Echipa 1');
	});

	it('lists groups and updates department/tags', async () => {
		const g = await service.registerGroup({ chatId: -100123, title: 'Echipa 1' });
		const updated = await service.updateGroup(g.id, {
			department: 'IT',
			defaultTags: 'urgenta, munca'
		});
		expect(updated.department).toBe('IT');
		expect(updated.defaultTags).toBe('urgenta, munca');

		const groups = await service.listGroups();
		expect(groups.map((x) => x.chatId)).toEqual([-100123]);
		expect(groups[0].department).toBe('IT');
	});

	it('tracks chat members and lists them', async () => {
		await service.registerGroup({ chatId: -100123, title: 'Echipa 1' });
		await service.upsertChatMember({
			chatId: -100123,
			userId: 42,
			firstName: 'Ana',
			username: 'ana'
		});
		await service.upsertChatMember({
			chatId: -100123,
			userId: 43,
			firstName: 'Radu',
			status: 'administrator'
		});
		// duplicate update merges, not duplicates
		await service.upsertChatMember({ chatId: -100123, userId: 42, firstName: 'Anca' });

		const members = await service.listChatMembers(-100123);
		expect(members).toHaveLength(2);
		const ana = members.find((m) => m.userId === 42);
		expect(ana?.firstName).toBe('Anca');
		expect(ana?.username).toBe('ana');
		expect(ana?.status).toBe('member');
	});

	it('syncGroup creates accounts only for active members', async () => {
		await service.registerGroup({ chatId: -100123, title: 'Echipa 1' });
		await service.upsertChatMember({ chatId: -100123, userId: 42, firstName: 'Ana' });
		await service.upsertChatMember({
			chatId: -100123,
			userId: 43,
			firstName: 'Radu',
			status: 'creator'
		});
		await service.upsertChatMember({
			chatId: -100123,
			userId: 44,
			firstName: 'Ion',
			status: 'kicked'
		});

		const first = await service.syncGroup(-100123);
		expect(first.created.map((v) => v.telegramId).sort()).toEqual([42, 43]);
		expect(first.existing).toHaveLength(0);

		const again = await service.syncGroup(-100123);
		expect(again.created).toHaveLength(0);
		expect(again.existing).toHaveLength(2);

		// accounts can now log identity by their telegram id
		const ana = await service.getVolunteerByTelegramId(42);
		expect(ana?.firstName).toBe('Ana');
		expect(ana?.active).toBe(true);
		expect(ana?.hasPassword).toBe(false);
	});
});
