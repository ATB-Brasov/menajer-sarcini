import { beforeEach, afterEach, describe, expect, it } from 'vitest';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { eq } from 'drizzle-orm';
import * as schema from './schema';
import { runMigrations } from './migrate';
import { ServiceError, TaskService } from '../core/services';
import { setGroupMessenger } from '../group-notifier';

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
		const task = await service.createTask({ title: 'Cumpărături' });
		expect(task.id).toBeGreaterThan(0);
		expect(task.title).toBe('Cumpărături');
		expect(task.status).toBe('idle');
		expect(task.points).toBe(10); // normal importance base
		expect(task.importance).toBe('normal');
		expect(task.kind).toBe('task');
		expect(task.assigneeId).toBeNull();
	});

	it('lists tasks in id order', async () => {
		await service.createTask({ title: 'a' });
		await service.createTask({ title: 'b' });
		const tasks = await service.listTasks();
		expect(tasks.map((t) => t.title)).toEqual(['a', 'b']);
	});

	it('records the creating group on tasks and resolves its title', async () => {
		await service.registerGroup({ chatId: -100123, title: 'Echipa 1' });
		const fromChat = await service.createTask({ title: 'din grup', groupChatId: -100123 });
		const fromWeb = await service.createTask({ title: 'din web' });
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
		const t1 = await service.createTask({ title: 'a' });
		const t2 = await service.createTask({ title: 'b' });
		const t3 = await service.createTask({ title: 'c' });
		await service.claimTask(t1.id, v.id);
		await service.claimTask(t2.id, v.id);
		await service.finishTask(t1.id, v.id);
		await service.claimTask(t3.id, other.id);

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

	it('claims an idle task and records the assignee', async () => {
		const v = await service.upsertVolunteer({ telegramId: 42 });
		const task = await service.createTask({ title: 'Curățenie' });
		const claimed = await service.claimTask(task.id, v.id);
		expect(claimed.status).toBe('working');
		expect(claimed.startedAt).not.toBeNull();

		const listed = await service.listTasks();
		expect(listed.find((t) => t.id === task.id)?.assigneeIds).toEqual([v.id]);
	});

	it('allows multiple assignees on uncapped tasks, enforces capacity', async () => {
		const v = await service.upsertVolunteer({ telegramId: 42 });
		const w = await service.upsertVolunteer({ telegramId: 43 });
		const open = await service.createTask({ title: 'sortare' });
		await service.claimTask(open.id, v.id);
		// uncapped: a second volunteer can join
		await service.claimTask(open.id, w.id);

		const capped = await service.createTask({ title: 'afis', neededAssignees: 1 });
		await service.claimTask(capped.id, v.id);
		await expect(service.claimTask(capped.id, w.id)).rejects.toMatchObject({
			code: 'task_full'
		} satisfies Partial<ServiceError>);
	});

	it('refusing a task unassigns the volunteer and returns it to idle', async () => {
		const v = await service.upsertVolunteer({ telegramId: 42 });
		const task = await service.createTask({ title: 'x' });
		await service.claimTask(task.id, v.id);
		expect((await service.getTask(task.id))?.status).toBe('working');

		const after = await service.refuseTask(task.id, v.id);
		expect(after.status).toBe('idle');
		expect(after.startedAt).toBeNull();

		const listed = await service.listTasks();
		expect(listed.find((t) => t.id === task.id)?.assigneeIds).toEqual([]);
	});

	it('refusing keeps the task working when other assignees remain', async () => {
		const v = await service.upsertVolunteer({ telegramId: 42 });
		const w = await service.upsertVolunteer({ telegramId: 43 });
		const task = await service.createTask({ title: 'x' });
		await service.claimTask(task.id, v.id);
		await service.claimTask(task.id, w.id);

		const after = await service.refuseTask(task.id, v.id);
		expect(after.status).toBe('working');

		const listed = await service.listTasks();
		expect(listed.find((t) => t.id === task.id)?.assigneeIds).toEqual([w.id]);
	});

	it('only the assignee can refuse their own task', async () => {
		const v = await service.upsertVolunteer({ telegramId: 42 });
		const w = await service.upsertVolunteer({ telegramId: 43 });
		const task = await service.createTask({ title: 'x' });
		await service.claimTask(task.id, v.id);

		await expect(service.refuseTask(task.id, w.id)).rejects.toMatchObject({
			code: 'not_assignee'
		} satisfies Partial<ServiceError>);
	});

	it('cannot refuse a finished task', async () => {
		const v = await service.upsertVolunteer({ telegramId: 42 });
		const task = await service.createTask({ title: 'x' });
		await service.claimTask(task.id, v.id);
		await service.finishTask(task.id, v.id);

		await expect(service.refuseTask(task.id, v.id)).rejects.toMatchObject({
			code: 'task_not_working'
		} satisfies Partial<ServiceError>);
	});

	it('refuses claiming a finished task or a missing task', async () => {
		const v = await service.upsertVolunteer({ telegramId: 42 });
		const task = await service.createTask({ title: 'x' });
		await service.claimTask(task.id, v.id);
		await service.finishTask(task.id, v.id);
		await expect(service.claimTask(task.id, v.id)).rejects.toMatchObject({
			code: 'task_not_idle'
		} satisfies Partial<ServiceError>);
		await expect(service.claimTask(999, v.id)).rejects.toMatchObject({
			code: 'task_not_found'
		} satisfies Partial<ServiceError>);
	});

	it('finishes a working task, awards points and writes the ledger', async () => {
		const v = await service.upsertVolunteer({ telegramId: 42 });
		const task = await service.createTask({ title: 'Plimbare câine' });
		await service.claimTask(task.id, v.id);
		const finished = await service.finishTask(task.id, v.id);
		expect(finished.status).toBe('finished');
		expect(finished.finishedAt).not.toBeNull();
		expect(finished.points).toBe(10);
		expect(await service.getPoints(v.id)).toBe(10);

		const { events } = await service.getPointsHistory(v.id);
		expect(events).toHaveLength(1);
		expect(events[0].taskId).toBe(task.id);
		expect(events[0].amount).toBe(10);
		expect(events[0].reason).toBe('finish');
	});

	it('stacks points across multiple finished tasks', async () => {
		const v = await service.upsertVolunteer({ telegramId: 7 });
		const t1 = await service.createTask({ title: 'a' });
		const t2 = await service.createTask({ title: 'b', bonus: 5 });
		await service.claimTask(t1.id, v.id);
		await service.claimTask(t2.id, v.id);
		await service.finishTask(t1.id, v.id);
		await service.finishTask(t2.id, v.id);
		expect(await service.getPoints(v.id)).toBe(25); // 10 + 15
	});

	it('refuses finishing by a non-assignee', async () => {
		const a = await service.upsertVolunteer({ telegramId: 42 });
		const b = await service.upsertVolunteer({ telegramId: 43 });
		const task = await service.createTask({ title: 'x' });
		await service.claimTask(task.id, a.id);
		await expect(service.finishTask(task.id, b.id)).rejects.toMatchObject({
			code: 'not_assignee'
		} satisfies Partial<ServiceError>);
	});

	it('refuses finishing a deliverable that is not working', async () => {
		const v = await service.upsertVolunteer({ telegramId: 42 });
		const task = await service.createTask({ title: 'x' });
		await expect(service.finishTask(task.id, v.id)).rejects.toMatchObject({
			code: 'task_not_working'
		} satisfies Partial<ServiceError>);
	});

	it('adds notes and returns them with the task', async () => {
		const a = await service.upsertVolunteer({ telegramId: 42, firstName: 'Ana' });
		const task = await service.createTask({ title: 'y' });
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
		await expect(service.createTask({ title: 'x' }, v.id)).rejects.toMatchObject({
			code: 'forbidden'
		} satisfies Partial<ServiceError>);
	});

	it('allows admins to create tasks', async () => {
		const owner = await service.upsertVolunteer({ telegramId: 1 });
		await service.bootstrapOwner(1);
		const task = await service.createTask({ title: 'x' }, owner.id);
		expect(task.id).toBeGreaterThan(0);
	});

	it('admins promote volunteers and demote admins', async () => {
		await service.bootstrapOwner(1);
		const dan = await service.upsertVolunteer({ telegramId: 2, firstName: 'Dan' });

		const admin = await service.setRole(
			dan.id,
			'administrator',
			(await service.getVolunteerByTelegramId(1))!.id
		);
		expect(admin.role).toBe('administrator');

		const eva = await service.upsertVolunteer({ telegramId: 3, firstName: 'Eva' });
		const promoted = await service.setRole(eva.id, 'administrator', admin.id);
		expect(promoted.role).toBe('administrator');

		const demoted = await service.setRole(eva.id, 'member', admin.id);
		expect(demoted.role).toBe('member');
	});

	it('admins cannot modify owners', async () => {
		await service.bootstrapOwner(1);
		const dan = await service.upsertVolunteer({ telegramId: 2, firstName: 'Dan' });
		const ownerId = (await service.getVolunteerByTelegramId(1))!.id;
		const admin = await service.setRole(dan.id, 'administrator', ownerId);
		await expect(service.setRole(ownerId, 'member', admin.id)).rejects.toMatchObject({
			code: 'forbidden'
		} satisfies Partial<ServiceError>);
	});

	it('the last owner cannot be demoted', async () => {
		await service.bootstrapOwner(1);
		const ownerId = (await service.getVolunteerByTelegramId(1))!.id;
		await expect(service.setRole(ownerId, 'member', ownerId)).rejects.toMatchObject({
			code: 'forbidden'
		} satisfies Partial<ServiceError>);
	});

	it('volunteers cannot change roles', async () => {
		const dan = await service.upsertVolunteer({ telegramId: 2, firstName: 'Dan' });
		await expect(service.setRole(dan.id, 'administrator', dan.id)).rejects.toMatchObject({
			code: 'forbidden'
		} satisfies Partial<ServiceError>);
	});

	it('cancel: assignee can cancel own task, others cannot, admins can', async () => {
		await service.bootstrapOwner(1);
		const ownerId = (await service.getVolunteerByTelegramId(1))!.id;
		const task = await service.createTask({ title: 'x' }, ownerId);
		const ana = await service.upsertVolunteer({ telegramId: 42, firstName: 'Ana' });
		const radu = await service.upsertVolunteer({ telegramId: 43, firstName: 'Radu' });
		await service.claimTask(task.id, ana.id);

		await expect(service.setStatus(task.id, 'canceled', radu.id)).rejects.toMatchObject({
			code: 'forbidden'
		} satisfies Partial<ServiceError>);

		const canceled = await service.setStatus(task.id, 'canceled', ana.id);
		expect(canceled.status).toBe('canceled');
	});

	it('admins can cancel any working task', async () => {
		await service.bootstrapOwner(1);
		const ownerId = (await service.getVolunteerByTelegramId(1))!.id;
		const task = await service.createTask({ title: 'x' }, ownerId);
		const ana = await service.upsertVolunteer({ telegramId: 42, firstName: 'Ana' });
		await service.claimTask(task.id, ana.id);
		const canceled = await service.setStatus(task.id, 'canceled', ownerId);
		expect(canceled.status).toBe('canceled');
	});

	it('admins can uncancel a canceled task back to idle', async () => {
		await service.bootstrapOwner(1);
		const ownerId = (await service.getVolunteerByTelegramId(1))!.id;
		const task = await service.createTask({ title: 'y' }, ownerId);
		const ana = await service.upsertVolunteer({ telegramId: 42, firstName: 'Ana' });
		await service.claimTask(task.id, ana.id);
		await service.setStatus(task.id, 'canceled', ownerId);
		const restored = await service.setStatus(task.id, 'idle', ownerId);
		expect(restored.status).toBe('idle');
	});

	it('volunteers cannot uncancel a task', async () => {
		await service.bootstrapOwner(1);
		const ownerId = (await service.getVolunteerByTelegramId(1))!.id;
		const task = await service.createTask({ title: 'z' }, ownerId);
		const ana = await service.upsertVolunteer({ telegramId: 42, firstName: 'Ana' });
		const radu = await service.upsertVolunteer({ telegramId: 43, firstName: 'Radu' });
		await service.claimTask(task.id, ana.id);
		await service.setStatus(task.id, 'canceled', ownerId);
		await expect(service.setStatus(task.id, 'idle', radu.id)).rejects.toMatchObject({
			code: 'forbidden'
		} satisfies Partial<ServiceError>);
	});

	it('creates tasks with a description', async () => {
		await service.bootstrapOwner(1);
		const ownerId = (await service.getVolunteerByTelegramId(1))!.id;
		const task = await service.createTask(
			{ title: 'Titlu', description: 'Descriere lungă' },
			ownerId
		);
		expect(task.description).toBe('Descriere lungă');
		const fetched = await service.getTask(task.id);
		expect(fetched?.description).toBe('Descriere lungă');
	});

	it('admins edit tasks, volunteers do not', async () => {
		await service.bootstrapOwner(1);
		const ownerId = (await service.getVolunteerByTelegramId(1))!.id;
		const ana = await service.upsertVolunteer({ telegramId: 42, firstName: 'Ana' });
		const task = await service.createTask({ title: 'vechi', description: 'desc veche' }, ownerId);

		const updated = await service.updateTask(task.id, ownerId, {
			title: 'nou',
			description: 'desc nouă',
			bonus: 5
		});
		expect(updated.title).toBe('nou');
		expect(updated.description).toBe('desc nouă');
		expect(updated.points).toBe(15); // normal base 10 + bonus 5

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
		const admin = await service.setRole(dan.id, 'administrator', ownerId);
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

describe('task model v2 — points formula', () => {
	let service: TaskService;
	let dbUrl: string;

	beforeEach(async () => {
		dbUrl = `file:${process.cwd()}/../../tmp/opencode/atbot-test-${Date.now()}-${Math.random().toString(36).slice(2)}.db`;
		await runMigrations(dbUrl);
		const client = createClient({ url: dbUrl });
		service = new TaskService(drizzle(client, { schema }));
	});

	it('bases worth on importance plus bonus', async () => {
		const low = await service.createTask({ title: 'l', importance: 'recommended' });
		const normal = await service.createTask({ title: 'n' });
		const high = await service.createTask({ title: 'h', importance: 'urgent', bonus: 10 });
		expect(low.points).toBe(5);
		expect(normal.points).toBe(10);
		expect(high.points).toBe(30);
	});

	it('accepts any non-negative integer bonus, rejecting negatives', async () => {
		// the multiple-of-5 constraint applied only to the predefined base
		const odd = await service.createTask({ title: 'x', bonus: 3 });
		expect(odd.points).toBe(13); // normal importance base 10 + 3
		await expect(service.createTask({ title: 'y', bonus: -5 })).rejects.toMatchObject({
			code: 'invalid_points'
		} satisfies Partial<ServiceError>);
	});

	it('awards an early bonus for finishing before the deadline', async () => {
		const v = await service.upsertVolunteer({ telegramId: 42 });
		const tomorrow = new Date(Date.now() + 86400000).toISOString();
		const task = await service.createTask({ title: 'devans', deadline: tomorrow });
		await service.claimTask(task.id, v.id);
		const finished = await service.finishTask(task.id, v.id);
		expect(finished.points).toBe(15); // 10 + 5 early
		expect(await service.getPoints(v.id)).toBe(15);
		const { events } = await service.getPointsHistory(v.id);
		expect(events[0].reason).toBe('finish_early');
	});

	it('awards no early bonus after the deadline or for events', async () => {
		const v = await service.upsertVolunteer({ telegramId: 42 });
		const yesterday = new Date(Date.now() - 86400000).toISOString();
		const late = await service.createTask({ title: 'târziu', deadline: yesterday });
		await service.claimTask(late.id, v.id);
		expect((await service.finishTask(late.id, v.id)).points).toBe(10);

		const soon = new Date(Date.now() + 86400000).toISOString();
		const event = await service.createTask({
			title: 'atelier',
			kind: 'event',
			startDate: soon,
			deadline: soon
		});
		await service.claimTask(event.id, v.id);
		// events can be closed from idle (attendance record)
		expect((await service.finishTask(event.id, v.id)).points).toBe(10);
	});

	it('pays every assignee the full award', async () => {
		const a = await service.upsertVolunteer({ telegramId: 42 });
		const b = await service.upsertVolunteer({ telegramId: 43 });
		const task = await service.createTask({ title: 'echipă' });
		await service.claimTask(task.id, a.id);
		await service.claimTask(task.id, b.id);
		await service.finishTask(task.id, a.id);
		expect(await service.getPoints(a.id)).toBe(10);
		expect(await service.getPoints(b.id)).toBe(10);
		const { events } = await service.getPointsHistory(b.id);
		expect(events).toHaveLength(1);
	});
});

describe('task model v2 — curation', () => {
	let service: TaskService;
	let dbUrl: string;

	beforeEach(async () => {
		dbUrl = `file:${process.cwd()}/../../tmp/opencode/atbot-test-${Date.now()}-${Math.random().toString(36).slice(2)}.db`;
		await runMigrations(dbUrl);
		const client = createClient({ url: dbUrl });
		service = new TaskService(drizzle(client, { schema }));
	});

	async function owner() {
		await service.bootstrapOwner(1);
		return (await service.getVolunteerByTelegramId(1))!;
	}

	it('routes curated tasks through the candidate pool', async () => {
		const admin = await owner();
		const v = await service.upsertVolunteer({ telegramId: 42 });
		const task = await service.createTask(
			{ title: 'afis', requiresApproval: true, neededAssignees: 1 },
			admin.id
		);

		await expect(service.claimTask(task.id, v.id)).rejects.toMatchObject({
			code: 'approval_required'
		} satisfies Partial<ServiceError>);

		await service.raiseHand(task.id, v.id);
		expect((await service.listCandidates(task.id)).map((c) => c.id)).toEqual([v.id]);

		// non-admins cannot promote
		await expect(service.promoteCandidate(task.id, v.id, v.id)).rejects.toMatchObject({
			code: 'forbidden'
		} satisfies Partial<ServiceError>);

		const promoted = await service.promoteCandidate(task.id, v.id, admin.id);
		expect(promoted.status).toBe('working');
		expect((await service.listTasks()).find((t) => t.id === task.id)?.assigneeIds).toEqual([v.id]);
		expect(await service.listCandidates(task.id)).toHaveLength(0);
	});

	it('raiseHand only works on curated tasks and rejects strangers', async () => {
		const v = await service.upsertVolunteer({ telegramId: 42 });
		const open = await service.createTask({ title: 'liberă' });
		await expect(service.raiseHand(open.id, v.id)).rejects.toMatchObject({
			code: 'not_curated'
		} satisfies Partial<ServiceError>);

		await expect(service.raiseHand(999, v.id)).rejects.toMatchObject({
			code: 'task_not_found'
		} satisfies Partial<ServiceError>);
	});

	it('promoteCandidate respects capacity', async () => {
		const admin = await owner();
		const a = await service.upsertVolunteer({ telegramId: 42 });
		const b = await service.upsertVolunteer({ telegramId: 43 });
		const task = await service.createTask(
			{ title: 'schimb', requiresApproval: true, neededAssignees: 1 },
			admin.id
		);
		await service.raiseHand(task.id, a.id);
		await service.raiseHand(task.id, b.id);
		await service.promoteCandidate(task.id, a.id, admin.id);
		await expect(service.promoteCandidate(task.id, b.id, admin.id)).rejects.toMatchObject({
			code: 'task_full'
		} satisfies Partial<ServiceError>);
	});

	it('listCandidateTaskIds returns the tasks a volunteer raised a hand on', async () => {
		const admin = await owner();
		const v = await service.upsertVolunteer({ telegramId: 42 });
		const t1 = await service.createTask({ title: 'unu', requiresApproval: true }, admin.id);
		const t2 = await service.createTask({ title: 'doi', requiresApproval: true }, admin.id);
		await service.createTask({ title: 'nesubscribed' }, admin.id);

		expect(await service.listCandidateTaskIds(v.id)).toEqual([]);

		await service.raiseHand(t1.id, v.id);
		await service.raiseHand(t2.id, v.id);
		const ids = await service.listCandidateTaskIds(v.id);
		expect(ids).toEqual(expect.arrayContaining([t1.id, t2.id]));
		expect(ids).toHaveLength(2);
	});

	it('preassigns a project follower onto a task', async () => {
		const admin = await owner();
		const v = await service.upsertVolunteer({ telegramId: 42 });
		const project = await service.createProject({ title: 'Campanie' }, admin.id);
		await service.followProject(project.id, v.id);
		const task = await service.createTask({ title: 'afiș', projectId: project.id }, admin.id);

		const assigned = await service.preassignFollower(task.id, v.id, admin.id);
		expect(assigned.status).toBe('working');
	});
});

describe('task model v2 — dependencies & subtasks', () => {
	let service: TaskService;
	let dbUrl: string;

	beforeEach(async () => {
		dbUrl = `file:${process.cwd()}/../../tmp/opencode/atbot-test-${Date.now()}-${Math.random().toString(36).slice(2)}.db`;
		await runMigrations(dbUrl);
		const client = createClient({ url: dbUrl });
		service = new TaskService(drizzle(client, { schema }));
	});

	it('adds and removes blocked-by edges, surfacing them on the list', async () => {
		const a = await service.createTask({ title: 'afis' });
		const b = await service.createTask({ title: 'printare' });
		await service.addDependency(b.id, a.id);

		let listed = await service.listTasks();
		expect(listed.find((t) => t.id === b.id)?.blockedBy.map((x) => x.id)).toEqual([a.id]);
		expect(listed.find((t) => t.id === a.id)?.blockedBy).toEqual([]);

		await service.removeDependency(b.id, a.id);
		listed = await service.listTasks();
		expect(listed.find((t) => t.id === b.id)?.blockedBy).toEqual([]);
	});

	it('rejects dependency cycles', async () => {
		const a = await service.createTask({ title: 'a' });
		const b = await service.createTask({ title: 'b' });
		const c = await service.createTask({ title: 'c' });
		await service.addDependency(b.id, a.id);
		await service.addDependency(c.id, b.id);
		await expect(service.addDependency(a.id, c.id)).rejects.toMatchObject({
			code: 'dependency_cycle'
		} satisfies Partial<ServiceError>);
		await expect(service.addDependency(a.id, a.id)).rejects.toMatchObject({
			code: 'dependency_cycle'
		} satisfies Partial<ServiceError>);
	});

	it('gates parent completion on open subtasks', async () => {
		const v = await service.upsertVolunteer({ telegramId: 42 });
		const parent = await service.createTask({ title: 'atelier' });
		const child = await service.createTask({ title: 'gustări', parentId: parent.id });
		await service.claimTask(parent.id, v.id);
		await service.claimTask(child.id, v.id);

		await expect(service.finishTask(parent.id, v.id)).rejects.toMatchObject({
			code: 'subtasks_open'
		} satisfies Partial<ServiceError>);

		const listed = await service.listTasks();
		expect(listed.find((t) => t.id === parent.id)?.subtaskOpen).toBe(1);
		expect(listed.find((t) => t.id === parent.id)?.subtaskTotal).toBe(1);

		await service.finishTask(child.id, v.id);
		const finished = await service.finishTask(parent.id, v.id);
		expect(finished.status).toBe('finished');
		// points stay with each task's own finisher: child paid v 10, parent pays v 10
		expect(await service.getPoints(v.id)).toBe(20);
	});

	it('canceled subtasks do not block the parent', async () => {
		const v = await service.upsertVolunteer({ telegramId: 42 });
		const parent = await service.createTask({ title: 'atelier' });
		const child = await service.createTask({ title: 'anulat', parentId: parent.id });
		await service.setStatus(child.id, 'canceled');
		await service.claimTask(parent.id, v.id);
		await expect(service.finishTask(parent.id, v.id)).resolves.toMatchObject({
			status: 'finished'
		});
	});

	it('caps subtask depth at one level', async () => {
		await service.bootstrapOwner(1);
		const ownerId = (await service.getVolunteerByTelegramId(1))!.id;
		const parent = await service.createTask({ title: 'părinte' });
		const child = await service.createTask({ title: 'copil', parentId: parent.id });
		await expect(service.createTask({ title: 'nepot', parentId: child.id })).rejects.toMatchObject({
			code: 'subtask_depth'
		} satisfies Partial<ServiceError>);
		// a task with children cannot become a subtask itself
		const otherRoot = await service.createTask({ title: 'alt rădăcină' });
		await expect(
			service.updateTask(parent.id, ownerId, { parentId: otherRoot.id })
		).rejects.toMatchObject({ code: 'subtask_depth' } satisfies Partial<ServiceError>);
	});

	it('subtasks are independent tasks that pay their own finisher', async () => {
		const organizer = await service.upsertVolunteer({ telegramId: 42, firstName: 'Ana' });
		const buyer = await service.upsertVolunteer({ telegramId: 43, firstName: 'Radu' });
		const workshop = await service.createTask({
			title: 'organizează atelierul',
			importance: 'urgent'
		});
		const snacks = await service.createTask({
			title: 'cumpără gustările',
			parentId: workshop.id,
			importance: 'recommended'
		});

		await service.claimTask(snacks.id, buyer.id);
		await service.finishTask(snacks.id, buyer.id);
		// the buyer earned the subtask's worth (low = 5)…
		expect(await service.getPoints(buyer.id)).toBe(5);
		// …and the organizer earned nothing from the child finishing
		expect(await service.getPoints(organizer.id)).toBe(0);
		// the parent's worth is its own importance base, untouched by children
		const listed = await service.listTasks();
		expect(listed.find((t) => t.id === workshop.id)?.points).toBe(20);
	});
});

describe('projects', () => {
	let service: TaskService;
	let dbUrl: string;

	beforeEach(async () => {
		dbUrl = `file:${process.cwd()}/../../tmp/opencode/atbot-test-${Date.now()}-${Math.random().toString(36).slice(2)}.db`;
		await runMigrations(dbUrl);
		const client = createClient({ url: dbUrl });
		service = new TaskService(drizzle(client, { schema }));
	});

	it('creates projects (admins only) and lists them with counts', async () => {
		const admin = await (async () => {
			await service.bootstrapOwner(1);
			return (await service.getVolunteerByTelegramId(1))!;
		})();
		const v = await service.upsertVolunteer({ telegramId: 42 });
		await expect(service.createProject({ title: 'x' }, v.id)).rejects.toMatchObject({
			code: 'forbidden'
		} satisfies Partial<ServiceError>);

		const project = await service.createProject({ title: 'Campanie' }, admin.id);
		await service.createTask({ title: 'a', projectId: project.id }, admin.id);
		await service.createTask({ title: 'b', projectId: project.id }, admin.id);
		await service.followProject(project.id, v.id);

		const listed = await service.listProjects(v.id);
		expect(listed).toHaveLength(1);
		expect(listed[0].taskCount).toBe(2);
		expect(listed[0].followerCount).toBe(1);
		expect(listed[0].following).toBe(true);
	});

	it('unfollows and archives projects', async () => {
		const admin = await (async () => {
			await service.bootstrapOwner(1);
			return (await service.getVolunteerByTelegramId(1))!;
		})();
		const v = await service.upsertVolunteer({ telegramId: 42 });
		const project = await service.createProject({ title: 'Campanie' }, admin.id);
		await service.followProject(project.id, v.id);
		await service.unfollowProject(project.id, v.id);
		expect((await service.listProjects(v.id))[0].following).toBe(false);

		const archived = await service.updateProject(project.id, { status: 'archived' });
		expect(archived.status).toBe('archived');
	});

	it('surfaces project titles on task lists', async () => {
		const admin = await (async () => {
			await service.bootstrapOwner(1);
			return (await service.getVolunteerByTelegramId(1))!;
		})();
		const project = await service.createProject({ title: 'Campanie' }, admin.id);
		await service.createTask({ title: 'a', projectId: project.id }, admin.id);
		const listed = await service.listTasks();
		expect(listed[0].projectTitle).toBe('Campanie');
	});
});

describe('phase 2 — tags prefill', () => {
	let service: TaskService;
	let dbUrl: string;

	beforeEach(async () => {
		dbUrl = `file:${process.cwd()}/../../tmp/opencode/atbot-test-${Date.now()}-${Math.random().toString(36).slice(2)}.db`;
		await runMigrations(dbUrl);
		const client = createClient({ url: dbUrl });
		service = new TaskService(drizzle(client, { schema }));
	});

	it('prefills tags from the group defaults when none are given', async () => {
		await service.registerGroup({ chatId: -100123, defaultTags: 'pr, afiș' });
		const fromGroup = await service.createTask({ title: 'a', groupChatId: -100123 });
		expect(fromGroup.tags).toEqual(['pr', 'afiș']);

		// explicit tags win over the group defaults
		const explicit = await service.createTask({
			title: 'b',
			groupChatId: -100123,
			tags: ['altele']
		});
		expect(explicit.tags).toEqual(['altele']);

		// web-created tasks get no tags
		const fromWeb = await service.createTask({ title: 'c' });
		expect(fromWeb.tags).toEqual([]);
	});
});

describe('group default project', () => {
	let service: TaskService;
	let dbUrl: string;

	beforeEach(async () => {
		dbUrl = `file:${process.cwd()}/../../tmp/opencode/atbot-test-${Date.now()}-${Math.random().toString(36).slice(2)}.db`;
		await runMigrations(dbUrl);
		const client = createClient({ url: dbUrl });
		service = new TaskService(drizzle(client, { schema }));
	});

	async function owner() {
		await service.bootstrapOwner(1);
		return (await service.getVolunteerByTelegramId(1))!;
	}

	it('assigns group-created tasks to the default project', async () => {
		const admin = await owner();
		const project = await service.createProject({ title: 'Campanie' }, admin.id);
		await service.registerGroup({ chatId: -100123, defaultProjectId: project.id });

		const fromGroup = await service.createTask({ title: 'a', groupChatId: -100123 });
		expect(fromGroup.projectId).toBe(project.id);

		// explicit project wins over the group default
		const other = await service.createProject({ title: 'Celălalt' }, admin.id);
		const explicit = await service.createTask({
			title: 'b',
			groupChatId: -100123,
			projectId: other.id
		});
		expect(explicit.projectId).toBe(other.id);

		// web-created tasks (no group chat) get no project
		const fromWeb = await service.createTask({ title: 'c' });
		expect(fromWeb.projectId).toBeNull();
	});

	it('skips an archived default project at creation', async () => {
		const admin = await owner();
		const project = await service.createProject({ title: 'Campanie' }, admin.id);
		await service.registerGroup({ chatId: -100123, defaultProjectId: project.id });
		await service.updateProject(project.id, { status: 'archived' });

		const task = await service.createTask({ title: 'a', groupChatId: -100123 });
		expect(task.projectId).toBeNull();
	});

	it('rejects archived or missing projects as the group default', async () => {
		const admin = await owner();
		const g = await service.registerGroup({ chatId: -100123 });
		const project = await service.createProject({ title: 'Campanie' }, admin.id);
		await service.updateProject(project.id, { status: 'archived' });

		await expect(service.updateGroup(g.id, { defaultProjectId: project.id })).rejects.toMatchObject(
			{
				code: 'project_archived'
			} satisfies Partial<ServiceError>
		);
		await expect(service.updateGroup(g.id, { defaultProjectId: 9999 })).rejects.toMatchObject({
			code: 'project_not_found'
		} satisfies Partial<ServiceError>);

		// clearing and setting a live project work
		await service.updateGroup(g.id, { defaultProjectId: null });
		expect((await service.getGroup(g.id))!.defaultProjectId).toBeNull();
		const live = await service.createProject({ title: 'Activ' }, admin.id);
		const set = await service.updateGroup(g.id, { defaultProjectId: live.id });
		expect(set.defaultProjectId).toBe(live.id);
	});
});

describe('phase 2 — reminders & event starts', () => {
	let service: TaskService;
	let dbUrl: string;

	beforeEach(async () => {
		dbUrl = `file:${process.cwd()}/../../tmp/opencode/atbot-test-${Date.now()}-${Math.random().toString(36).slice(2)}.db`;
		await runMigrations(dbUrl);
		const client = createClient({ url: dbUrl });
		service = new TaskService(drizzle(client, { schema }));
	});

	it('surfaces only tasks whose deadline/start is within 24h', async () => {
		const in2h = new Date(Date.now() + 2 * 3600_000).toISOString();
		const in48h = new Date(Date.now() + 48 * 3600_000).toISOString();
		const soon = await service.createTask({ title: 'curând', deadline: in2h });
		await service.createTask({ title: 'târziu', deadline: in48h });
		await service.createTask({ title: 'fără termen' });
		const event = await service.createTask({ title: 'atelier', kind: 'event', startDate: in2h });

		let due = await service.dueReminders();
		expect(due.map((t) => t.id).sort()).toEqual([soon.id, event.id].sort());
		expect(due.find((t) => t.id === event.id)?.kind).toBe('event');

		await service.markReminded(soon.id);
		due = await service.dueReminders();
		expect(due.map((t) => t.id)).toEqual([event.id]);
	});

	it('skips finished, canceled and already-past tasks', async () => {
		const v = await service.upsertVolunteer({ telegramId: 42 });
		const past = new Date(Date.now() - 3600_000).toISOString();
		const in2h = new Date(Date.now() + 2 * 3600_000).toISOString();

		const done = await service.createTask({ title: 'gata', deadline: in2h });
		await service.claimTask(done.id, v.id);
		await service.finishTask(done.id, v.id);
		const canceled = await service.createTask({ title: 'anulat', deadline: in2h });
		await service.setStatus(canceled.id, 'canceled');
		await service.createTask({ title: 'expirat', deadline: past });

		expect(await service.dueReminders()).toEqual([]);
	});

	it('flips due events to working, leaving other tasks alone', async () => {
		const past = new Date(Date.now() - 3600_000).toISOString();
		const future = new Date(Date.now() + 3600_000).toISOString();

		const event = await service.createTask({ title: 'atelier', kind: 'event', startDate: past });
		const futureEvent = await service.createTask({
			title: 'viitor',
			kind: 'event',
			startDate: future
		});
		const deliverable = await service.createTask({ title: 'sarcină', startDate: past });

		expect(await service.startDueEvents()).toBe(1);

		const listed = await service.listTasks();
		const byId = new Map(listed.map((t) => [t.id, t]));
		expect(byId.get(event.id)?.status).toBe('working');
		expect(byId.get(event.id)?.startedAt).not.toBeNull();
		expect(byId.get(futureEvent.id)?.status).toBe('idle');
		expect(byId.get(deliverable.id)?.status).toBe('idle');
	});
});

describe('phase 2 — notifications', () => {
	let service: TaskService;
	let dbUrl: string;

	beforeEach(async () => {
		dbUrl = `file:${process.cwd()}/../../tmp/opencode/atbot-test-${Date.now()}-${Math.random().toString(36).slice(2)}.db`;
		await runMigrations(dbUrl);
		const client = createClient({ url: dbUrl });
		service = new TaskService(drizzle(client, { schema }));
	});

	async function owner() {
		await service.bootstrapOwner(1);
		return (await service.getVolunteerByTelegramId(1))!;
	}

	it('discovery on creation is urgent-only by default; assignment stays directed', async () => {
		const admin = await owner();
		const follower = await service.upsertVolunteer({ telegramId: 42, firstName: 'Ana' });
		const project = await service.createProject({ title: 'Campanie' }, admin.id);
		await service.followProject(project.id, follower.id);

		// §9 default: a NORMAL project task reaches nobody on creation
		await service.createTask({ title: 'obișnuit', projectId: project.id }, admin.id);
		expect(await service.pendingNotifications()).toEqual([]);

		// urgent → discovery DM to the follower (visibility + no override →
		// default urgent passes), not to the actor
		const task = await service.createTask(
			{ title: 'afiș', projectId: project.id, importance: 'urgent' },
			admin.id
		);
		let pending = await service.pendingNotifications();
		expect(pending).toHaveLength(1);
		expect(pending[0].telegramId).toBe(42);
		expect(pending[0].text).toContain('afiș');
		expect(pending[0].text).toContain('Campanie');

		// claiming notifies the follower, not the assignee (directed stream)
		await service.markNotificationsSent(pending.map((n) => n.id));
		await service.claimTask(task.id, admin.id);
		pending = await service.pendingNotifications();
		expect(pending).toHaveLength(1);
		expect(pending[0].volunteerId).toBe(follower.id);

		// the in-app log accumulates everything
		const log = await service.listNotifications(follower.id);
		expect(log).toHaveLength(2);
	});

	it('skips Telegram-less volunteers and deduplicates nothing silently', async () => {
		const admin = await owner();
		const webOnly = await service.createAccount({ email: 'ana@example.com' });
		const project = await service.createProject({ title: 'Campanie' }, admin.id);
		await service.followProject(project.id, webOnly.volunteer.id);

		// urgent would qualify for discovery — still nothing without Telegram
		await service.createTask(
			{ title: 'afiș', projectId: project.id, importance: 'urgent' },
			admin.id
		);
		expect(await service.pendingNotifications()).toEqual([]);
		expect(await service.listNotifications(webOnly.volunteer.id)).toEqual([]);
	});

	it('normal tasks stay silent without overrides, even claimed', async () => {
		const admin = await owner();
		const follower = await service.upsertVolunteer({ telegramId: 42 });
		const project = await service.createProject({ title: 'Campanie' }, admin.id);
		await service.followProject(project.id, follower.id);

		// §9: default = urgent only; claiming a global task is directed but
		// project-scoped DMs only exist for project tasks → nothing queues
		const plain = await service.createTask({ title: 'afară din proiect' }, admin.id);
		await service.claimTask(plain.id, admin.id);
		expect(await service.pendingNotifications()).toEqual([]);
	});

	it('notifies project followers when an assignee refuses', async () => {
		const admin = await owner();
		const follower = await service.upsertVolunteer({ telegramId: 42, firstName: 'Ana' });
		const project = await service.createProject({ title: 'Campanie' }, admin.id);
		await service.followProject(project.id, follower.id);
		const task = await service.createTask({ title: 'afiș', projectId: project.id }, admin.id);
		await service.markNotificationsSent((await service.pendingNotifications()).map((n) => n.id));

		await service.claimTask(task.id, admin.id);
		await service.markNotificationsSent((await service.pendingNotifications()).map((n) => n.id));

		await service.refuseTask(task.id, admin.id);
		const pending = await service.pendingNotifications();
		expect(pending).toHaveLength(1);
		expect(pending[0].volunteerId).toBe(follower.id);
		expect(pending[0].text).toContain('renunțat');
		expect(pending[0].text).toContain('afiș');
	});
});

describe('group notifications on refuse', () => {
	let service: TaskService;
	let dbUrl: string;
	let sent: { chatId: number; text: string }[];

	beforeEach(async () => {
		dbUrl = `file:${process.cwd()}/../../tmp/opencode/atbot-test-${Date.now()}-${Math.random().toString(36).slice(2)}.db`;
		await runMigrations(dbUrl);
		const client = createClient({ url: dbUrl });
		service = new TaskService(drizzle(client, { schema }));
		sent = [];
		setGroupMessenger((chatId, text) => {
			sent.push({ chatId, text });
			return Promise.resolve();
		});
	});

	afterEach(() => {
		setGroupMessenger(null);
	});

	async function owner() {
		await service.bootstrapOwner(1);
		return (await service.getVolunteerByTelegramId(1))!;
	}

	it('refusing the last assignee announces the task is available in the group', async () => {
		const admin = await owner();
		await service.registerGroup({ chatId: -1001, title: 'Test' });
		const volunteer = await service.upsertVolunteer({ telegramId: 42, firstName: 'Ana' });
		const task = await service.createTask({ title: 'Sortare', groupChatId: -1001 }, admin.id);
		await service.claimTask(task.id, volunteer.id);

		const after = await service.refuseTask(task.id, volunteer.id);
		expect(after.status).toBe('idle');
		expect(sent).toHaveLength(1);
		expect(sent[0].chatId).toBe(-1001);
		expect(sent[0].text).toContain('disponibilă');
		expect(sent[0].text).toContain('#' + task.id);
	});

	it('refusing while other assignees remain still posts a short message', async () => {
		const admin = await owner();
		const v = await service.upsertVolunteer({ telegramId: 42, firstName: 'Ana' });
		const w = await service.upsertVolunteer({ telegramId: 43, firstName: 'Dan' });
		await service.registerGroup({ chatId: -1001, title: 'Test' });
		const task = await service.createTask({ title: 'Curățenie', groupChatId: -1001 }, admin.id);
		await service.claimTask(task.id, v.id);
		await service.claimTask(task.id, w.id);

		const after = await service.refuseTask(task.id, v.id);
		expect(after.status).toBe('working');
		expect(sent).toHaveLength(1);
		expect(sent[0].text).toContain('renunțat');
		expect(sent[0].text).toContain('Ana');
	});

	it('web-only tasks notify admins when the last assignee refuses', async () => {
		const admin = await owner();
		const volunteer = await service.upsertVolunteer({ telegramId: 42, firstName: 'Ana' });
		const task = await service.createTask({ title: 'Web task' }, admin.id);
		await service.claimTask(task.id, volunteer.id);
		await service.markNotificationsSent((await service.pendingNotifications()).map((n) => n.id));

		await service.refuseTask(task.id, volunteer.id);
		const pending = await service.pendingNotifications();
		expect(pending).toHaveLength(1);
		expect(pending[0].volunteerId).toBe(admin.id);
		expect(pending[0].text).toContain('disponibilă');
		expect(pending[0].text).toContain('#' + task.id);
	});
});

describe('two-stream notification router (Robotyaga §9/§10/§5.3)', () => {
	let service: TaskService;
	let client: ReturnType<typeof createClient>;
	let dbUrl: string;
	let sent: { chatId: number; text: string }[];

	beforeEach(async () => {
		dbUrl = `file:${process.cwd()}/../../tmp/opencode/atbot-router-${Date.now()}-${Math.random().toString(36).slice(2)}.db`;
		await runMigrations(dbUrl);
		client = createClient({ url: dbUrl });
		service = new TaskService(drizzle(client, { schema }));
		sent = [];
		setGroupMessenger((chatId, text) => {
			sent.push({ chatId, text });
			return Promise.resolve();
		});
	});

	afterEach(() => {
		setGroupMessenger(null);
	});

	async function owner() {
		await service.bootstrapOwner(1);
		return (await service.getVolunteerByTelegramId(1))!;
	}

	async function addOverride(
		memberId: number,
		kind: 'department' | 'project' | 'tag',
		scopeId: number,
		mode: 'all' | 'none'
	): Promise<void> {
		await client.execute(
			`INSERT INTO notification_overrides (member_id, scope_kind, scope_id, mode, created_at)
			 VALUES (${memberId}, '${kind}', ${scopeId}, '${mode}', '2026-01-01T00:00:00.000Z')`
		);
	}

	const queued = async () =>
		(await service.pendingNotifications()).map((n) => n.volunteerId).sort((a, b) => a - b);

	it('urgent reaches every visible member except the actor; normal reaches none', async () => {
		const o = await owner();
		const m1 = await service.upsertVolunteer({ telegramId: 42 });
		const m2 = await service.upsertVolunteer({ telegramId: 43 });

		await service.createTask({ title: 'urgent', importance: 'urgent' }, o.id);
		expect(await queued()).toEqual([m1.id, m2.id].sort((a, b) => a - b));

		await service.markNotificationsSent((await service.pendingNotifications()).map((n) => n.id));
		await service.createTask({ title: 'normal' }, o.id); // §9 default: silent
		expect(await queued()).toEqual([]);
	});

	it('department overrides: all invites, none silences even urgent, any-all beats none', async () => {
		const o = await owner();
		const mA = await service.upsertVolunteer({ telegramId: 42 }); // override all
		const mB = await service.upsertVolunteer({ telegramId: 43 }); // override none
		const mC = await service.upsertVolunteer({ telegramId: 44 }); // all + none conflict
		const outsider = await service.upsertVolunteer({ telegramId: 45 }); // not in dept
		const dept = await service.createDepartment('Dezvoltare', o.id);
		for (const m of [mA, mB, mC]) await service.addDepartmentMember(dept.id, m.id, o.id);
		await addOverride(mA.id, 'department', dept.id, 'all');
		await addOverride(mB.id, 'department', dept.id, 'none');

		// dept-rooted task through a bound chat (§10 producer)
		const chat = await service.registerGroup({ chatId: -1001, title: 'D' });
		await service.updateGroup(chat.id, { linkKind: 'department', linkId: dept.id });

		// NORMAL: default silent — only an 'all' override invites mA
		await service.createTask({ title: 'cald', groupChatId: -1001, tags: ['eticheta'] }, o.id);
		expect(await queued()).toEqual([mA.id]);

		// URGENT: default would reach all VISIBLE — 'none' silences mB,
		// outsiders are invisible, mC joins via an 'all' on the dept
		await service.markNotificationsSent((await service.pendingNotifications()).map((n) => n.id));
		await addOverride(mC.id, 'department', dept.id, 'all');
		await service.createTask(
			{ title: 'fierbinte', groupChatId: -1001, importance: 'urgent' },
			o.id
		);
		expect(await queued()).toEqual([mA.id, mC.id].sort((a, b) => a - b));
		// (mB: dept-none beats the urgent default; outsider: not visible at all)

		// visibility-wins: a member muted on the dept but 'all' on the task tag
		await service.markNotificationsSent((await service.pendingNotifications()).map((n) => n.id));
		// D17 already registered 'eticheta' when the owner created the tagged
		// task — look the row up instead of inserting.
		const registry = await client.execute(
			`SELECT id FROM tags WHERE name = 'eticheta' AND scope_kind = 'global'`
		);
		const tagId = Number(registry.rows[0].id);
		await addOverride(mC.id, 'tag', tagId, 'none'); // none on tag + all on dept
		await addOverride(outsider.id, 'tag', tagId, 'all'); // tag-all but invisible → no DM
		await service.createTask(
			{ title: 'conflict', groupChatId: -1001, tags: ['eticheta'], importance: 'urgent' },
			o.id
		);
		// mC: dept-all wins over tag-none; outsider: tag-all cannot beat invisibility
		expect(await queued()).toEqual([mA.id, mC.id].sort((a, b) => a - b));
	});

	it('tag overrides reach members on global tasks via the registry (§8/D4)', async () => {
		const o = await owner();
		const follower = await service.upsertVolunteer({ telegramId: 42 });
		const other = await service.upsertVolunteer({ telegramId: 43 });
		const registry = await client.execute(
			`INSERT INTO tags (org_id, name, scope_kind, scope_id, created_at)
			 VALUES (1, 'social', 'global', 0, '2026-01-01T00:00:00.000Z') RETURNING id`
		);
		const tagId = Number(registry.rows[0].id);
		await addOverride(follower.id, 'tag', tagId, 'all');

		// NORMAL global task with the followed tag → follower only
		await service.createTask({ title: 'postare', tags: ['social'] }, o.id);
		expect(await queued()).toEqual([follower.id]);

		// a tag nobody registered an override for stays default-silent
		await service.markNotificationsSent((await service.pendingNotifications()).map((n) => n.id));
		await service.createTask({ title: 'altele', tags: ['necunoscut'] }, o.id);
		expect(await queued()).toEqual([]);
		expect(await service.listNotifications(other.id)).toEqual([]);
	});

	it('level chats get urgent discovery for their own level only (§10/D13)', async () => {
		const o = await owner();
		const project = await service.createProject({ title: 'Campanie' }, o.id);
		const dept = await service.createDepartment('Dezvoltare', o.id);

		await service.registerGroup({ chatId: -1001, title: 'org' });
		const projChat = await service.registerGroup({ chatId: -1002, title: 'proj' });
		await service.updateGroup(projChat.id, { linkKind: 'project', linkId: project.id });
		const deptChat = await service.registerGroup({ chatId: -1003, title: 'dept' });
		await service.updateGroup(deptChat.id, { linkKind: 'department', linkId: dept.id });

		// urgent GLOBAL → org chat only
		await service.createTask({ title: 'gata', importance: 'urgent' }, o.id);
		expect(sent.map((s) => s.chatId)).toEqual([-1001]);
		sent = [];

		// normal global → no chat post at all (urgent-only default for chats)
		await service.createTask({ title: 'încet' }, o.id);
		expect(sent).toEqual([]);

		// urgent PROJECT task → only the project-bound chat
		await service.createTask(
			{ title: 'proiect', projectId: project.id, importance: 'urgent' },
			o.id
		);
		expect(sent.map((s) => s.chatId)).toEqual([-1002]);
		sent = [];

		// urgent DEPT task (created in the dept chat) → only that chat, and it
		// appears exactly once even though the chat is both origin and level link
		await service.createTask(
			{ title: 'departament', groupChatId: -1003, importance: 'urgent' },
			o.id
		);
		expect(sent.map((s) => s.chatId)).toEqual([-1003]);
	});

	it('accepting a suggestion fires discovery into the receiving scope', async () => {
		const o = await owner();
		const receiver = await service.upsertVolunteer({ telegramId: 42 });
		await service.setRole(receiver.id, 'administrator', o.id);
		const member = await service.upsertVolunteer({ telegramId: 44 });
		const outsider = await service.upsertVolunteer({ telegramId: 43 });
		const dept = await service.createDepartment('Dezvoltare', o.id);
		await service.addDepartmentMember(dept.id, receiver.id, o.id);
		await service.addDepartmentMember(dept.id, member.id, o.id);
		await addOverride(member.id, 'department', dept.id, 'all');

		// NORMAL global → silent; transferring it into the dept must re-run
		// discovery for the NEW scope only (and skip the deciding receiver)
		const task = await service.createTask({ title: 'transferat' }, o.id);
		expect(await queued()).toEqual([]);
		await service.suggestTask(task.id, 'department', dept.id, o.id);
		expect(await queued()).toEqual([]); // pending stays caged
		await service.decideSuggestion(task.id, true, receiver.id);
		expect(await queued()).toEqual([member.id]); // dept-all member; receiver is the decider
		expect(await service.listNotifications(outsider.id)).toEqual([]);
	});

	it('remindAccepters DMs every accepter regardless of overrides (§5.3/D11)', async () => {
		const o = await owner();
		const v1 = await service.upsertVolunteer({ telegramId: 42 });
		const v2 = await service.upsertVolunteer({ telegramId: 43 });
		const registry = await client.execute(
			`INSERT INTO tags (org_id, name, scope_kind, scope_id, created_at)
			 VALUES (1, 'hr', 'global', 0, '2026-01-01T00:00:00.000Z') RETURNING id`
		);
		await addOverride(v2.id, 'tag', Number(registry.rows[0].id), 'none');

		const task = await service.createTask({ title: 'cu termen', tags: ['hr'] }, o.id);
		await service.claimTask(task.id, v1.id);
		await service.claimTask(task.id, v2.id);
		await service.markNotificationsSent((await service.pendingNotifications()).map((n) => n.id));

		await service.remindAccepters(task.id, '⏳ în 24h');
		// both accepters — the tag-none override cannot mute a reminder
		expect(await queued()).toEqual([v1.id, v2.id].sort((a, b) => a - b));
		expect(await service.listNotifications(o.id)).toEqual([]); // never accepted → nothing
	});
});

describe('trash and permanent deletion', () => {
	let service: TaskService;
	let dbUrl: string;
	let db: ReturnType<typeof drizzle<typeof schema>>;

	beforeEach(async () => {
		dbUrl = `file:${process.cwd()}/../../tmp/opencode/atbot-test-${Date.now()}-${Math.random().toString(36).slice(2)}.db`;
		await runMigrations(dbUrl);
		const client = createClient({ url: dbUrl });
		db = drizzle(client, { schema });
		service = new TaskService(db);
	});

	async function owner() {
		await service.bootstrapOwner(1);
		return (await service.getVolunteerByTelegramId(1))!;
	}

	it('only admins can trash, restore or purge', async () => {
		const volunteer = await service.upsertVolunteer({ telegramId: 42 });
		const task = await service.createTask({ title: 'x' });
		await expect(service.trashTask(task.id, volunteer.id)).rejects.toMatchObject({
			code: 'forbidden'
		});
		const admin = await owner();
		await service.trashTask(task.id, admin.id);
		await expect(service.restoreTask(task.id, volunteer.id)).rejects.toMatchObject({
			code: 'forbidden'
		});
		await expect(service.purgeTrashTask(task.id, volunteer.id)).rejects.toMatchObject({
			code: 'forbidden'
		});
	});

	it('trash hides the task from every view while it sits in the trash', async () => {
		const admin = await owner();
		const task = await service.createTask({ title: 'Secrete', assigneeIds: [admin.id] }, admin.id);

		const deleted = await service.trashTask(task.id, admin.id);
		expect(deleted.deletedAt).not.toBeNull();

		expect(await service.listTasks()).toHaveLength(0);
		expect(await service.getTask(task.id)).toBeNull();
		expect(await service.getDashboardSummary(admin.id)).toEqual({
			finished: 0,
			total: 0,
			inProgress: 0
		});

		const trash = await service.listTrash();
		expect(trash).toHaveLength(1);
		expect(trash[0].id).toBe(task.id);
		expect(trash[0].deletedAt).not.toBeNull();

		// a trashed task is unreachable for every action that targets live tasks
		await expect(service.claimTask(task.id, admin.id)).rejects.toMatchObject({
			code: 'task_not_found'
		});
		await expect(service.addNote(task.id, admin.id, 'memento')).rejects.toMatchObject({
			code: 'task_not_found'
		});
		await expect(service.setStatus(task.id, 'canceled', admin.id)).rejects.toMatchObject({
			code: 'task_not_found'
		});
	});

	it('trashing a parent takes its subtasks along', async () => {
		const admin = await owner();
		const parent = await service.createTask({ title: 'P' }, admin.id);
		const child = await service.createTask({ title: 'C', parentId: parent.id }, admin.id);

		await service.trashTask(parent.id, admin.id);
		expect(await service.listTasks()).toHaveLength(0);
		expect(await service.listTrash()).toHaveLength(2);
		expect(await service.getTask(child.id)).toBeNull();
	});

	it('restore revives the whole group deleted together', async () => {
		const admin = await owner();
		const parent = await service.createTask({ title: 'P' }, admin.id);
		const child = await service.createTask({ title: 'C', parentId: parent.id }, admin.id);
		const unrelated = await service.createTask({ title: 'U' }, admin.id);
		await service.trashTask(parent.id, admin.id);

		// restoring the child still revives the parent it was trashed with
		const restored = await service.restoreTask(child.id, admin.id);
		expect(restored.deletedAt).toBeNull();
		expect(await service.listTrash()).toHaveLength(0);
		expect(await service.listTasks()).toHaveLength(3);
		expect(await service.getTask(parent.id)).not.toBeNull();
		expect((await service.listTasks()).find((t) => t.id === unrelated.id)).toBeTruthy();
	});

	it('permanent purge removes the task and its data for good', async () => {
		const admin = await owner();
		const volunteer = await service.upsertVolunteer({ telegramId: 42 });
		const task = await service.createTask({ title: 'T' }, admin.id);
		await service.claimTask(task.id, volunteer.id);
		await service.finishTask(task.id, volunteer.id);
		await service.addNote(task.id, admin.id, 'memento');

		const pointsAfterFinish = await service.getPoints(volunteer.id);
		await service.trashTask(task.id, admin.id);
		await service.purgeTrashTask(task.id, admin.id);

		expect(await service.listTrash()).toHaveLength(0);
		expect(await service.listTasks()).toHaveLength(0);
		expect(await service.getTask(task.id)).toBeNull();
		await expect(service.claimTask(task.id, volunteer.id)).rejects.toMatchObject({
			code: 'task_not_found'
		});
		// points already awarded stay with the volunteer; only the ledger lines vanish
		expect(await service.getPoints(volunteer.id)).toBe(pointsAfterFinish);
		expect((await service.getPointsHistory(volunteer.id)).events).toHaveLength(0);
	});

	it('the cleanup job purges only trashed tasks past the retention window', async () => {
		const admin = await owner();
		const fresh = await service.createTask({ title: 'proaspat' });
		const old = await service.createTask({ title: 'veche' });
		await service.trashTask(fresh.id, admin.id);
		await service.trashTask(old.id, admin.id);
		await db
			.update(schema.tasks)
			.set({ deletedAt: new Date(Date.now() - 8 * 24 * 3600_000).toISOString() })
			.where(eq(schema.tasks.id, old.id));

		const purged = await service.purgeExpiredDeletedTasks();
		expect(purged).toBe(1);
		const trash = await service.listTrash();
		expect(trash).toHaveLength(1);
		expect(trash[0].id).toBe(fresh.id);
	});
});

describe('password recovery (via linked Telegram)', () => {
	let service: TaskService;
	let db: ReturnType<typeof drizzle<typeof schema>>;

	beforeEach(async () => {
		const dbUrl = `file:${process.cwd()}/../../tmp/opencode/atbot-test-${Date.now()}-${Math.random().toString(36).slice(2)}.db`;
		await runMigrations(dbUrl);
		const client = createClient({ url: dbUrl });
		db = drizzle(client, { schema });
		service = new TaskService(db);
	});

	/** Web account with a (temp) password and a linked Telegram chat. */
	async function linkedAccount(email: string, telegramId: number) {
		const { volunteer, tempPassword } = await service.createAccount({ email });
		await service.linkTelegram(volunteer.id, telegramId);
		return { volunteer, tempPassword };
	}

	it('requests a code, resets the password and logs in with it', async () => {
		const { volunteer: v, tempPassword: oldPassword } = await linkedAccount('ana@example.com', 42);

		const reset = await service.requestPasswordReset('ANA@example.com');
		expect(reset).not.toBeNull();
		expect(reset!.telegramId).toBe(42);
		expect(reset!.code).toMatch(/^\d{6}$/);

		await service.resetPassword('ana@example.com', reset!.code, 'parola-noua-123');

		// new password works, old one is dead
		const me = await service.verifyLogin('ana@example.com', 'parola-noua-123');
		expect(me.id).toBe(v.id);
		await expect(service.verifyLogin('ana@example.com', oldPassword)).rejects.toMatchObject({
			code: 'invalid_credentials'
		} satisfies Partial<ServiceError>);
		// no forced first-login change anymore
		expect(me.mustSetPassword).toBe(false);
	});

	it('matches usernames typed with or without the leading @', async () => {
		const { volunteer: v, tempPassword } = await linkedAccount('ana@example.com', 42);
		await db
			.update(schema.volunteers)
			.set({ username: 'ana' })
			.where(eq(schema.volunteers.id, v.id));

		// login accepts @ana as well as ana
		const byHandle = await service.verifyLogin('@ana', tempPassword);
		expect(byHandle.id).toBe(v.id);
		const byPlain = await service.verifyLogin('ana', tempPassword);
		expect(byPlain.id).toBe(v.id);

		// so does the recovery flow
		const reset = await service.requestPasswordReset('@ana');
		expect(reset!.telegramId).toBe(42);
	});

	it('answers null for unknown, disabled, telegram-less or password-less accounts', async () => {
		// unknown identifier
		expect(await service.requestPasswordReset('nimeni@example.com')).toBeNull();

		// account without a linked Telegram
		await service.createAccount({ email: 'fara-telegram@example.com' });
		expect(await service.requestPasswordReset('fara-telegram@example.com')).toBeNull();

		// Telegram-only account without a web password
		await service.upsertVolunteer({ telegramId: 42 });
		expect(await service.requestPasswordReset('42')).toBeNull();

		// disabled account
		const { volunteer: v } = await linkedAccount('ana@example.com', 43);
		await service.bootstrapOwner(1);
		const owner = (await service.getVolunteerByTelegramId(1))!;
		await service.setActive(v.id, false, owner.id);
		expect(await service.requestPasswordReset('ana@example.com')).toBeNull();
	});

	it('rejects wrong codes and dies after five guesses', async () => {
		await linkedAccount('ana@example.com', 42);
		const reset = await service.requestPasswordReset('ana@example.com');

		for (let i = 0; i < 5; i++) {
			await expect(
				service.resetPassword('ana@example.com', '000000', 'parola-noua-123')
			).rejects.toMatchObject({ code: 'invalid_code' } satisfies Partial<ServiceError>);
		}
		// the guess budget is exhausted: even the real code no longer verifies
		await expect(
			service.resetPassword('ana@example.com', reset!.code, 'parola-noua-123')
		).rejects.toMatchObject({ code: 'invalid_code' } satisfies Partial<ServiceError>);
	});

	it('expired codes are rejected and cleaned up', async () => {
		const v = await linkedAccount('ana@example.com', 42);
		const reset = await service.requestPasswordReset('ana@example.com');
		await db
			.update(schema.passwordResets)
			.set({ expiresAt: new Date(Date.now() - 1000).toISOString() })
			.where(eq(schema.passwordResets.volunteerId, v.volunteer.id));

		await expect(
			service.resetPassword('ana@example.com', reset!.code, 'parola-noua-123')
		).rejects.toMatchObject({ code: 'invalid_code' } satisfies Partial<ServiceError>);

		// the dead row is gone: retrying needs a fresh request
		const again = await service.requestPasswordReset('ana@example.com');
		expect(again!.code).not.toBe(reset!.code);
	});

	it('a new request replaces the previous code', async () => {
		await linkedAccount('ana@example.com', 42);
		const first = await service.requestPasswordReset('ana@example.com');
		const second = await service.requestPasswordReset('ana@example.com');

		await expect(
			service.resetPassword('ana@example.com', first!.code, 'parola-noua-123')
		).rejects.toMatchObject({ code: 'invalid_code' } satisfies Partial<ServiceError>);
		await service.resetPassword('ana@example.com', second!.code, 'parola-noua-123');
		expect(await service.verifyLogin('ana@example.com', 'parola-noua-123')).not.toBeNull();
	});

	it('resetting the password revokes every session of the volunteer', async () => {
		const { volunteer: v } = await linkedAccount('ana@example.com', 42);
		const { token } = await service.createSession(v.id);
		expect(await service.resolveSession(token)).not.toBeNull();

		const reset = await service.requestPasswordReset('ana@example.com');
		await service.resetPassword('ana@example.com', reset!.code, 'parola-noua-123');

		expect(await service.resolveSession(token)).toBeNull();
	});
});

describe('task source message reference', () => {
	let service: TaskService;

	beforeEach(async () => {
		const dbUrl = `file:${process.cwd()}/../../tmp/opencode/atbot-test-${Date.now()}-${Math.random().toString(36).slice(2)}.db`;
		await runMigrations(dbUrl);
		const client = createClient({ url: dbUrl });
		service = new TaskService(drizzle(client, { schema }));
	});

	it('stores the originating Telegram message on bot-created tasks', async () => {
		await service.bootstrapOwner(1);
		const admin = (await service.getVolunteerByTelegramId(1))!;

		const task = await service.createTask(
			{ title: 'afis', groupChatId: -1001234567890, sourceMessageId: 42 },
			admin.id
		);
		expect(task.sourceMessageId).toBe(42);
		expect((await service.getTask(task.id))?.sourceMessageId).toBe(42);

		// web-created tasks carry no reference
		const web = await service.createTask({ title: 'web' }, admin.id);
		expect(web.sourceMessageId).toBeNull();
	});
});

describe('robotyaga foundation — root level & authorship', () => {
	let service: TaskService;
	let dbUrl: string;

	beforeEach(async () => {
		dbUrl = `file:${process.cwd()}/../../tmp/opencode/atbot-root-${Date.now()}-${Math.random().toString(36).slice(2)}.db`;
		await runMigrations(dbUrl);
		const client = createClient({ url: dbUrl });
		service = new TaskService(drizzle(client, { schema }));
	});

	async function owner() {
		await service.bootstrapOwner(1);
		return (await service.getVolunteerByTelegramId(1))!;
	}

	it('records the author and roots tasks by project', async () => {
		const admin = await owner();
		const project = await service.createProject({ title: 'Campanie' }, admin.id);

		const plain = await service.createTask({ title: 'global' }, admin.id);
		expect(plain.createdBy).toBe(admin.id);
		expect(plain.rootKind).toBe('global');
		expect(plain.rootId).toBeNull();

		const rooted = await service.createTask(
			{ title: 'în proiect', projectId: project.id },
			admin.id
		);
		expect(rooted.rootKind).toBe('project');
		expect(rooted.rootId).toBe(project.id);

		// creation without a recorded actor stays honest (author unknown)
		const actorless = await service.createTask({ title: 'fără autor' });
		expect(actorless.createdBy).toBeNull();
	});

	it('keeps the root level in sync when the project changes', async () => {
		const admin = await owner();
		const project = await service.createProject({ title: 'Campanie' }, admin.id);
		const task = await service.createTask({ title: 't' }, admin.id);
		expect(task.rootKind).toBe('global');

		const moved = await service.updateTask(task.id, admin.id, { projectId: project.id });
		expect(moved.rootKind).toBe('project');
		expect(moved.rootId).toBe(project.id);

		const retitled = await service.updateTask(task.id, admin.id, { title: 'alt titlu' });
		expect(retitled.rootKind).toBe('project'); // untouched when projectId absent
		expect(retitled.rootId).toBe(project.id);

		const unrooted = await service.updateTask(task.id, admin.id, { projectId: null });
		expect(unrooted.rootKind).toBe('global');
		expect(unrooted.rootId).toBeNull();
	});

	it('an explicit department root wins over inheritance; one root only (web picker)', async () => {
		const o = await owner();
		const m = await service.upsertVolunteer({ telegramId: 42 });
		const dept = await service.createDepartment('Dezvoltare', o.id);

		// explicit departmentId → department root, no project carried
		const t = await service.createTask({ title: 'pe nivel', departmentId: dept.id }, o.id);
		expect(t.rootKind).toBe('department');
		expect(t.rootId).toBe(dept.id);
		expect(t.projectId).toBeNull();

		// missing department fails loudly
		await expect(
			service.createTask({ title: 'x', departmentId: 9999 }, o.id)
		).rejects.toMatchObject({ code: 'department_not_found' } satisfies Partial<ServiceError>);

		// two explicit roots are refused
		const project = await service.createProject({ title: 'P' }, o.id);
		await expect(
			service.createTask({ title: 'x', departmentId: dept.id, projectId: project.id }, o.id)
		).rejects.toMatchObject({ code: 'invalid_target' } satisfies Partial<ServiceError>);

		// the matrix still gates who may create at that root
		await expect(
			service.createTask({ title: 'x', departmentId: dept.id }, m.id)
		).rejects.toMatchObject({ code: 'forbidden' } satisfies Partial<ServiceError>);
	});
});

describe('robotyaga visibility, gates & membership', () => {
	let service: TaskService;
	let client: ReturnType<typeof createClient>;
	let dbUrl: string;

	beforeEach(async () => {
		dbUrl = `file:${process.cwd()}/../../tmp/opencode/atbot-vis-${Date.now()}-${Math.random().toString(36).slice(2)}.db`;
		await runMigrations(dbUrl);
		client = createClient({ url: dbUrl });
		service = new TaskService(drizzle(client, { schema }));
	});

	async function owner() {
		await service.bootstrapOwner(1);
		return (await service.getVolunteerByTelegramId(1))!;
	}

	const ids = (list: { id: number }[]) => list.map((t) => t.id).sort((a, b) => a - b);

	it('filters discovery by root level with the own-work safety net', async () => {
		const admin = await owner();
		const project = await service.createProject({ title: 'Campanie' }, admin.id);
		const globalTask = await service.createTask({ title: 'global' }, admin.id);
		const projectTask = await service.createTask(
			{ title: 'în proiect', projectId: project.id },
			admin.id
		);
		const m = await service.upsertVolunteer({ telegramId: 42 });

		// plain member: global only
		let seen = await service.listTasksForVolunteer(m.id);
		expect(ids(seen.tasks)).toEqual([globalTask.id]);

		// self-service join (global scope) → project tasks appear
		await service.followProject(project.id, m.id);
		seen = await service.listTasksForVolunteer(m.id);
		expect(ids(seen.tasks)).toEqual([globalTask.id, projectTask.id].sort((a, b) => a - b));

		// leave → project task gone again…
		await service.unfollowProject(project.id, m.id);
		seen = await service.listTasksForVolunteer(m.id);
		expect(ids(seen.tasks)).toEqual([globalTask.id]);

		// …unless it is their own work: admin assigns them → safety net shows it
		await service.preassignFollower(projectTask.id, m.id, admin.id);
		seen = await service.listTasksForVolunteer(m.id);
		expect(ids(seen.tasks)).toEqual([globalTask.id, projectTask.id].sort((a, b) => a - b));

		// the owner sees everything, no filter
		const all = await service.listTasksForVolunteer(admin.id);
		expect(all.tasks.length).toBe(2);
	});

	it('hides invisible tasks from getTask, claim and offer', async () => {
		const admin = await owner();
		const project = await service.createProject({ title: 'Campanie' }, admin.id);
		const projectTask = await service.createTask(
			{ title: 'secret', projectId: project.id, requiresApproval: true },
			admin.id
		);
		const m = await service.upsertVolunteer({ telegramId: 42 });
		const mCtx = (await service.loadActorContext(m.id))!;
		const adminCtx = (await service.loadActorContext(admin.id))!;

		expect(await service.getTask(projectTask.id, mCtx)).toBeNull();
		expect(await service.getTask(projectTask.id, adminCtx)).not.toBeNull(); // owner: unfiltered
		await expect(service.claimTask(projectTask.id, m.id)).rejects.toMatchObject({
			code: 'task_not_found'
		} satisfies Partial<ServiceError>);
		await expect(service.raiseHand(projectTask.id, m.id)).rejects.toMatchObject({
			code: 'task_not_found'
		} satisfies Partial<ServiceError>);

		// after joining, both work again
		await service.followProject(project.id, m.id);
		expect(await service.getTask(projectTask.id, mCtx)).not.toBeNull();
	});

	it('administrator transition: rights until the first department link (D8)', async () => {
		const ownerV = await owner();
		const adm = await service.upsertVolunteer({ telegramId: 77 });
		await service.setRole(adm.id, 'administrator', ownerV.id);
		const project = await service.createProject({ title: 'Campanie' }, ownerV.id);
		const task = await service.createTask(
			{ title: 'în proiect', projectId: project.id },
			ownerV.id
		);

		// unlinked project → the admin keeps pre-department rights
		const edited = await service.updateTask(task.id, adm.id, { title: 'editat de admin' });
		expect(edited.title).toBe('editat de admin');

		// link the project to a department the admin does not belong to
		await client.execute(
			`INSERT INTO departments (org_id, name, created_at) VALUES (1, 'Dezvoltare', '2026-01-01T00:00:00.000Z')`
		);
		const dept = (await client.execute(`SELECT id FROM departments WHERE name = 'Dezvoltare'`))
			.rows[0];
		const deptId = Number(dept.id);
		await client.execute(
			`INSERT INTO project_departments (project_id, department_id) VALUES (${project.id}, ${deptId})`
		);
		await expect(service.updateTask(task.id, adm.id, { title: ' blocat' })).rejects.toMatchObject({
			code: 'forbidden'
		} satisfies Partial<ServiceError>);

		// membership in that department restores the in-scope admin rights
		await client.execute(
			`INSERT INTO department_members (department_id, member_id, created_at) VALUES (${deptId}, ${adm.id}, '2026-01-01T00:00:00.000Z')`
		);
		const ok = await service.updateTask(task.id, adm.id, { title: ' din nou' });
		expect(ok.title).toBe(' din nou');

		// the lead (project creator) keeps rights throughout
		const asLead = await service.updateTask(task.id, ownerV.id, { title: ' de owner' });
		expect(asLead.title).toBe(' de owner');
	});

	it('membership: join/leave writes project_members with eligibility gating', async () => {
		const admin = await owner();
		const project = await service.createProject({ title: 'Global', description: null }, admin.id);
		const m = await service.upsertVolunteer({ telegramId: 42 });

		await service.followProject(project.id, m.id);
		let summary = await service.listProjects(m.id);
		expect(summary.find((p) => p.id === project.id)?.following).toBe(true);
		expect(summary.find((p) => p.id === project.id)?.followerCount).toBe(1);
		expect((await service.listProjectFollowers(project.id)).map((v) => v.id)).toEqual([m.id]);

		await service.unfollowProject(project.id, m.id);
		summary = await service.listProjects(m.id);
		expect(summary.find((p) => p.id === project.id)?.following).toBe(false);
		expect(summary.find((p) => p.id === project.id)?.followerCount).toBe(0);

		// department-specific: ineligible without membership, eligible with it
		await client.execute(
			`INSERT INTO departments (org_id, name, created_at) VALUES (1, 'Dezvoltare', '2026-01-01T00:00:00.000Z')`
		);
		const deptId = Number(
			(await client.execute(`SELECT id FROM departments WHERE name = 'Dezvoltare'`)).rows[0].id
		);
		await client.execute(`UPDATE projects SET scope = 'department' WHERE id = ${project.id}`);
		await client.execute(
			`INSERT INTO project_departments (project_id, department_id) VALUES (${project.id}, ${deptId})`
		);
		await expect(service.followProject(project.id, m.id)).rejects.toMatchObject({
			code: 'forbidden'
		} satisfies Partial<ServiceError>);
		await client.execute(
			`INSERT INTO department_members (department_id, member_id, created_at) VALUES (${deptId}, ${m.id}, '2026-01-01T00:00:00.000Z')`
		);
		await service.followProject(project.id, m.id); // now eligible
		expect((await service.listProjects(m.id)).find((p) => p.id === project.id)?.following).toBe(
			true
		);
	});

	it('creation follows the matrix: members need scopes, leads and admins do not', async () => {
		const ownerV = await owner();
		const project = await service.createProject({ title: 'Campanie' }, ownerV.id);
		const m = await service.upsertVolunteer({ telegramId: 42 });

		// plain member: refused at every root
		await expect(service.createTask({ title: 'x' }, m.id)).rejects.toMatchObject({
			code: 'forbidden'
		} satisfies Partial<ServiceError>);
		await expect(
			service.createTask({ title: 'x', projectId: project.id }, m.id)
		).rejects.toMatchObject({ code: 'forbidden' } satisfies Partial<ServiceError>);

		// member granted a project scope → taskmaster for this project
		await client.execute(
			`INSERT INTO taskmaster_scopes (member_id, scope_kind, scope_id, created_at) VALUES (${m.id}, 'project', ${project.id}, '2026-01-01T00:00:00.000Z')`
		);
		const scoped = await service.createTask({ title: ' de master', projectId: project.id }, m.id);
		expect(scoped.createdBy).toBe(m.id);
		expect(scoped.rootKind).toBe('project');

		// …but still refused at global root (no global scope)
		await expect(service.createTask({ title: 'x' }, m.id)).rejects.toMatchObject({
			code: 'forbidden'
		} satisfies Partial<ServiceError>);
	});
});

describe('departments — CRUD & writer rules (Robotyaga §3/§4)', () => {
	let service: TaskService;
	let client: ReturnType<typeof createClient>;
	let dbUrl: string;

	beforeEach(async () => {
		dbUrl = `file:${process.cwd()}/../../tmp/opencode/atbot-dept-${Date.now()}-${Math.random().toString(36).slice(2)}.db`;
		await runMigrations(dbUrl);
		client = createClient({ url: dbUrl });
		service = new TaskService(drizzle(client, { schema }));
	});

	async function owner() {
		await service.bootstrapOwner(1);
		return (await service.getVolunteerByTelegramId(1))!;
	}

	it('creation is owner-only', async () => {
		const o = await owner();
		const adm = await service.upsertVolunteer({ telegramId: 77 });
		await service.setRole(adm.id, 'administrator', o.id);
		const m = await service.upsertVolunteer({ telegramId: 42 });

		const dept = await service.createDepartment(' Dezvoltare ', o.id);
		expect(dept.name).toBe('Dezvoltare');
		expect(dept.memberIds).toEqual([]);

		await expect(service.createDepartment('X', adm.id)).rejects.toMatchObject({
			code: 'forbidden'
		} satisfies Partial<ServiceError>);
		await expect(service.createDepartment('X', m.id)).rejects.toMatchObject({
			code: 'forbidden'
		} satisfies Partial<ServiceError>);
	});

	it('settings edits go to the owner and the department own admins only', async () => {
		const o = await owner();
		const adm = await service.upsertVolunteer({ telegramId: 77 });
		await service.setRole(adm.id, 'administrator', o.id);
		const other = await service.upsertVolunteer({ telegramId: 78 });
		await service.setRole(other.id, 'administrator', o.id);
		const m = await service.upsertVolunteer({ telegramId: 42 });
		const dept = await service.createDepartment('Dezvoltare', o.id);
		await service.addDepartmentMember(dept.id, adm.id, o.id);

		const renamed = await service.updateDepartment(dept.id, { name: 'Platformă' }, adm.id);
		expect(renamed.name).toBe('Platformă');
		await service.updateDepartment(dept.id, { name: 'Înapoi' }, o.id);

		await expect(
			service.updateDepartment(dept.id, { name: 'Hack' }, other.id)
		).rejects.toMatchObject({ code: 'forbidden' } satisfies Partial<ServiceError>);
		await expect(service.updateDepartment(dept.id, { name: 'Hack' }, m.id)).rejects.toMatchObject({
			code: 'forbidden'
		} satisfies Partial<ServiceError>);
		await expect(service.updateDepartment(9999, { name: 'X' }, o.id)).rejects.toMatchObject({
			code: 'department_not_found'
		} satisfies Partial<ServiceError>);
	});

	it('membership writes: owner for admins, own-dept admins for plain members (D3/§4.2)', async () => {
		const o = await owner();
		const adm = await service.upsertVolunteer({ telegramId: 77 });
		await service.setRole(adm.id, 'administrator', o.id);
		const adm2 = await service.upsertVolunteer({ telegramId: 78 });
		await service.setRole(adm2.id, 'administrator', o.id);
		const m1 = await service.upsertVolunteer({ telegramId: 42 });
		const m2 = await service.upsertVolunteer({ telegramId: 43 });
		const dept = await service.createDepartment('Dezvoltare', o.id);

		// owner adds a plain member… and an administrator (dept-admin assignment)
		await service.addDepartmentMember(dept.id, m1.id, o.id);
		await service.addDepartmentMember(dept.id, adm.id, o.id);
		expect((await service.listDepartments())[0].memberIds).toEqual(
			expect.arrayContaining([m1.id, adm.id])
		);

		// the department's own admin adds another plain member
		await service.addDepartmentMember(dept.id, m2.id, adm.id);

		// …but not an administrator — that is the owner-only assignment
		await expect(service.addDepartmentMember(dept.id, adm2.id, adm.id)).rejects.toMatchObject({
			code: 'forbidden'
		} satisfies Partial<ServiceError>);
		// …and cannot remove one either
		await expect(service.removeDepartmentMember(dept.id, adm.id, adm.id)).rejects.toMatchObject({
			code: 'forbidden'
		} satisfies Partial<ServiceError>);

		// plain members never write membership
		await expect(service.addDepartmentMember(dept.id, m2.id, m1.id)).rejects.toMatchObject({
			code: 'forbidden'
		} satisfies Partial<ServiceError>);

		// removal works for plain members (owner + own-dept admin)
		await service.removeDepartmentMember(dept.id, m2.id, adm.id);
		expect((await service.listDepartments())[0].memberIds).not.toContain(m2.id);

		await expect(service.addDepartmentMember(9999, m1.id, o.id)).rejects.toMatchObject({
			code: 'department_not_found'
		} satisfies Partial<ServiceError>);
	});

	it('deletion: owner-only, refuses while in use, drops memberships', async () => {
		const o = await owner();
		const adm = await service.upsertVolunteer({ telegramId: 77 });
		await service.setRole(adm.id, 'administrator', o.id);
		const m = await service.upsertVolunteer({ telegramId: 42 });
		const dept = await service.createDepartment('Dezvoltare', o.id);
		await service.addDepartmentMember(dept.id, m.id, o.id);
		const empty = await service.createDepartment('Go', o.id);

		await expect(service.deleteDepartment(dept.id, adm.id)).rejects.toMatchObject({
			code: 'forbidden'
		} satisfies Partial<ServiceError>);

		// rooted tasks block deletion
		const task = await service.createTask({ title: 't' }, o.id);
		await client.execute(
			`UPDATE tasks SET root_kind = 'department', root_id = ${dept.id} WHERE id = ${task.id}`
		);
		await expect(service.deleteDepartment(dept.id, o.id)).rejects.toMatchObject({
			code: 'department_in_use'
		} satisfies Partial<ServiceError>);
		// …same for project links
		await client.execute(
			`UPDATE tasks SET root_kind = 'global', root_id = NULL WHERE id = ${task.id}`
		);
		await client.execute(
			`INSERT INTO projects (title, created_at) VALUES ('P', '2026-01-01T00:00:00.000Z')`
		);
		await client.execute(
			`INSERT INTO project_departments (project_id, department_id) VALUES (1, ${dept.id})`
		);
		await expect(service.deleteDepartment(dept.id, o.id)).rejects.toMatchObject({
			code: 'department_in_use'
		} satisfies Partial<ServiceError>);
		await client.execute(`DELETE FROM project_departments`);

		// empty department deletes fine, memberships drop with it
		await service.deleteDepartment(empty.id, o.id);
		await service.deleteDepartment(dept.id, o.id);
		expect(await service.listDepartments()).toEqual([]);
		const mCtx = (await service.loadActorContext(m.id))!;
		expect(mCtx.departments).toEqual([]);
	});
});

describe('chat→level linking (Robotyaga §10)', () => {
	let service: TaskService;
	let dbUrl: string;

	beforeEach(async () => {
		dbUrl = `file:${process.cwd()}/../../tmp/opencode/atbot-link-${Date.now()}-${Math.random().toString(36).slice(2)}.db`;
		await runMigrations(dbUrl);
		const client = createClient({ url: dbUrl });
		service = new TaskService(drizzle(client, { schema }));
	});

	async function owner() {
		await service.bootstrapOwner(1);
		return (await service.getVolunteerByTelegramId(1))!;
	}

	it('binding validation: targets must exist, projects must be active', async () => {
		const o = await owner();
		const g = await service.registerGroup({ chatId: -100123, title: 'Chat' });

		// org = the single-organisation default
		const orgLinked = await service.updateGroup(g.id, { linkKind: 'org', linkId: null });
		expect(orgLinked.linkKind).toBe('org');
		expect(orgLinked.linkId).toBe(1);

		await expect(
			service.updateGroup(g.id, { linkKind: 'department', linkId: null })
		).rejects.toMatchObject({ code: 'department_not_found' } satisfies Partial<ServiceError>);
		await expect(
			service.updateGroup(g.id, { linkKind: 'department', linkId: 9999 })
		).rejects.toMatchObject({ code: 'department_not_found' } satisfies Partial<ServiceError>);

		const dept = await service.createDepartment('Dezvoltare', o.id);
		const linked = await service.updateGroup(g.id, { linkKind: 'department', linkId: dept.id });
		expect(linked.linkKind).toBe('department');
		expect(linked.linkId).toBe(dept.id);

		await expect(
			service.updateGroup(g.id, { linkKind: 'project', linkId: 9999 })
		).rejects.toMatchObject({ code: 'project_not_found' } satisfies Partial<ServiceError>);
		const p = await service.createProject({ title: 'Campanie' }, o.id);
		await service.updateProject(p.id, { status: 'archived' });
		await expect(
			service.updateGroup(g.id, { linkKind: 'project', linkId: p.id })
		).rejects.toMatchObject({ code: 'project_archived' } satisfies Partial<ServiceError>);

		const live = await service.createProject({ title: 'Activ' }, o.id);
		const projLinked = await service.updateGroup(g.id, {
			linkKind: 'project',
			linkId: live.id
		});
		expect(projLinked.linkKind).toBe('project');
		expect(projLinked.linkId).toBe(live.id);
	});

	it('tasks created in a bound chat inherit the level as their root', async () => {
		const o = await owner();
		const dept = await service.createDepartment('Dezvoltare', o.id);
		const project = await service.createProject({ title: 'Campanie' }, o.id);

		// department-bound chat → department root, no project carried
		const deptChat = await service.registerGroup({ chatId: -1001, title: 'Dept chat' });
		await service.updateGroup(deptChat.id, { linkKind: 'department', linkId: dept.id });
		const t = await service.createTask({ title: 'd', groupChatId: -1001 }, o.id);
		expect(t.rootKind).toBe('department');
		expect(t.rootId).toBe(dept.id);
		expect(t.projectId).toBeNull();

		// subtask inherits the parent root exactly — the chat link cannot retarget it
		const sub = await service.createTask({ title: 's', parentId: t.id }, o.id);
		expect(sub.rootKind).toBe('department');
		expect(sub.rootId).toBe(dept.id);

		// project-bound chat → project root (no legacy defaultProjectId needed)
		const projChat = await service.registerGroup({ chatId: -1002, title: 'Proj chat' });
		await service.updateGroup(projChat.id, { linkKind: 'project', linkId: project.id });
		const pt = await service.createTask({ title: 'p', groupChatId: -1002 }, o.id);
		expect(pt.rootKind).toBe('project');
		expect(pt.rootId).toBe(project.id);
		expect(pt.projectId).toBe(project.id);

		// org-bound chat keeps the legacy defaultProjectId behavior
		const legacy = await service.createProject({ title: 'Vechi' }, o.id);
		await service.registerGroup({ chatId: -1003, defaultProjectId: legacy.id });
		const ot = await service.createTask({ title: 'o', groupChatId: -1003 }, o.id);
		expect(ot.rootKind).toBe('project');
		expect(ot.projectId).toBe(legacy.id);

		// unbound chat (web-style, no link data) stays global
		const g = await service.createTask({ title: 'web' }, o.id);
		expect(g.rootKind).toBe('global');
	});

	it('creation at a bound root follows the permission matrix', async () => {
		const o = await owner();
		const adm = await service.upsertVolunteer({ telegramId: 77 });
		await service.setRole(adm.id, 'administrator', o.id);
		const m = await service.upsertVolunteer({ telegramId: 42 });
		const dept = await service.createDepartment('Dezvoltare', o.id);
		const chat = await service.registerGroup({ chatId: -1001, title: 'Dept chat' });
		await service.updateGroup(chat.id, { linkKind: 'department', linkId: dept.id });

		// administrator outside the department: refused at that root
		await expect(
			service.createTask({ title: 'x', groupChatId: -1001 }, adm.id)
		).rejects.toMatchObject({ code: 'forbidden' } satisfies Partial<ServiceError>);
		// plain member without scopes: refused too
		await expect(
			service.createTask({ title: 'x', groupChatId: -1001 }, m.id)
		).rejects.toMatchObject({ code: 'forbidden' } satisfies Partial<ServiceError>);

		// membership in the department grants creation there (D3: admin = dept admin)
		await service.addDepartmentMember(dept.id, adm.id, o.id);
		const t = await service.createTask({ title: 'ok', groupChatId: -1001 }, adm.id);
		expect(t.rootKind).toBe('department');
		expect(t.createdBy).toBe(adm.id);
	});
});

describe('suggestion flow (Robotyaga §5.1)', () => {
	let service: TaskService;
	let dbUrl: string;

	beforeEach(async () => {
		dbUrl = `file:${process.cwd()}/../../tmp/opencode/atbot-sugg-${Date.now()}-${Math.random().toString(36).slice(2)}.db`;
		await runMigrations(dbUrl);
		const client = createClient({ url: dbUrl });
		service = new TaskService(drizzle(client, { schema }));
	});

	async function setup() {
		const o = await service.bootstrapOwner(1).then(() => service.getVolunteerByTelegramId(1));
		// receiver: administrator inside the target department
		const receiver = await service.upsertVolunteer({ telegramId: 77 });
		await service.setRole(receiver.id, 'administrator', o!.id);
		// outsider admin: administrator with no department
		const outsider = await service.upsertVolunteer({ telegramId: 78 });
		await service.setRole(outsider.id, 'administrator', o!.id);
		// plain member
		const m = await service.upsertVolunteer({ telegramId: 42 });
		const dept = await service.createDepartment('Dezvoltare', o!.id);
		await service.addDepartmentMember(dept.id, receiver.id, o!.id);
		return { o: o!, receiver, outsider, m, dept };
	}

	it('hides pending tasks from everyone but suggester and receivers (D9)', async () => {
		const { o, receiver, outsider, m, dept } = await setup();
		const task = await service.createTask({ title: 'de transferat' }, o.id);

		// before: visible to the plain member and both admins
		expect((await service.listTasksForVolunteer(m.id)).tasks.map((t) => t.id)).toContain(task.id);

		await service.suggestTask(task.id, 'department', dept.id, o.id);

		// plain member + uninvolved admin: gone from lists and detail
		expect((await service.listTasksForVolunteer(m.id)).tasks.map((t) => t.id)).not.toContain(
			task.id
		);
		expect((await service.listTasksForVolunteer(outsider.id)).tasks.map((t) => t.id)).not.toContain(
			task.id
		);
		const outsiderCtx = (await service.loadActorContext(outsider.id))!;
		expect(await service.getTask(task.id, outsiderCtx)).toBeNull();

		// suggester (owner) and the receiving department's admin still see it
		const ownerCtx = (await service.loadActorContext(o.id))!;
		const receiverCtx = (await service.loadActorContext(receiver.id))!;
		expect((await service.listTasksForVolunteer(o.id)).tasks.map((t) => t.id)).toContain(task.id);
		expect(await service.getTask(task.id, ownerCtx)).not.toBeNull();
		expect((await service.listTasksForVolunteer(receiver.id)).tasks.map((t) => t.id)).toContain(
			task.id
		);
		expect(await service.getTask(task.id, receiverCtx)).not.toBeNull();
	});

	it('accept transfers the root and republishes into the target scope', async () => {
		const { o, receiver, m, dept } = await setup();
		const task = await service.createTask({ title: 'global' }, o.id);
		await service.suggestTask(task.id, 'department', dept.id, o.id);

		const accepted = await service.decideSuggestion(task.id, true, receiver.id);
		expect(accepted.rootKind).toBe('department');
		expect(accepted.rootId).toBe(dept.id);
		expect(accepted.projectId).toBeNull();

		// published: the department's plain member now sees it…
		expect((await service.listTasksForVolunteer(m.id)).tasks.map((t) => t.id)).not.toContain(
			task.id
		);
		await service.addDepartmentMember(dept.id, m.id, o.id);
		expect((await service.listTasksForVolunteer(m.id)).tasks.map((t) => t.id)).toContain(task.id);

		// …and the active suggestion row is done
		const detail = await service.getTask(task.id);
		expect(detail?.suggestion).toBeNull();
	});

	it('accept into a project syncs projectId; the lead decides', async () => {
		const { o, m } = await setup();
		const project = await service.createProject({ title: 'Campanie' }, o.id);
		const task = await service.createTask({ title: 'către proiect' }, o.id);
		await service.suggestTask(task.id, 'project', project.id, o.id);

		// a plain member cannot decide
		await expect(service.decideSuggestion(task.id, true, m.id)).rejects.toMatchObject({
			code: 'forbidden'
		} satisfies Partial<ServiceError>);

		// the creator is the seeded lead
		const accepted = await service.decideSuggestion(task.id, true, o.id);
		expect(accepted.rootKind).toBe('project');
		expect(accepted.rootId).toBe(project.id);
		expect(accepted.projectId).toBe(project.id);
	});

	it('reject marks stale and rescopes; resuggest + accept returns to idle', async () => {
		const { o, receiver, m, dept } = await setup();
		const task = await service.createTask({ title: 'de revizuit' }, o.id);
		await service.suggestTask(task.id, 'department', dept.id, o.id);

		const rejected = await service.decideSuggestion(task.id, false, receiver.id);
		expect(rejected.status).toBe('stale');

		// stale stays in the suggestion cage: outsider member still cannot see it
		expect((await service.listTasksForVolunteer(m.id)).tasks.map((t) => t.id)).not.toContain(
			task.id
		);
		// …and cannot be claimed
		await expect(service.claimTask(task.id, m.id)).rejects.toMatchObject({
			code: 'task_not_found'
		} satisfies Partial<ServiceError>);

		// the suggester sees the outcome (rejected row in their list) and may resuggest
		const mine = await service.listSuggestions((await service.loadActorContext(o.id))!);
		expect(mine.find((s) => s.task.id === task.id)?.suggestion.status).toBe('rejected');
		await service.suggestTask(task.id, 'department', dept.id, o.id);

		// the receiver's accept after resuggest returns the task to work
		const accepted = await service.decideSuggestion(task.id, true, receiver.id);
		expect(accepted.status).toBe('idle');
		expect(accepted.rootKind).toBe('department');
	});

	it('gates: who may suggest, decide, and how often', async () => {
		const { o, receiver, outsider, m, dept } = await setup();
		const task = await service.createTask({ title: 't' }, o.id);

		// plain members do not suggest
		await expect(service.suggestTask(task.id, 'department', dept.id, m.id)).rejects.toMatchObject({
			code: 'forbidden'
		} satisfies Partial<ServiceError>);
		// global targets are not suggestion targets
		await expect(service.suggestTask(task.id, 'global', 1, o.id)).rejects.toMatchObject({
			code: 'invalid_target'
		} satisfies Partial<ServiceError>);

		await service.suggestTask(task.id, 'department', dept.id, o.id);
		// one pending per task
		await expect(service.suggestTask(task.id, 'department', dept.id, o.id)).rejects.toMatchObject({
			code: 'suggestion_exists'
		} satisfies Partial<ServiceError>);
		// nobody claims an unpublished task — not even the suggester
		await expect(service.claimTask(task.id, o.id)).rejects.toMatchObject({
			code: 'task_not_idle'
		} satisfies Partial<ServiceError>);

		// only the receiving department's admin decides (not outsiders, not members)
		await expect(service.decideSuggestion(task.id, true, outsider.id)).rejects.toMatchObject({
			code: 'forbidden'
		} satisfies Partial<ServiceError>);
		await expect(service.decideSuggestion(task.id, true, m.id)).rejects.toMatchObject({
			code: 'forbidden'
		} satisfies Partial<ServiceError>);
		await service.decideSuggestion(task.id, true, receiver.id);

		// no pending anymore
		await expect(service.decideSuggestion(task.id, true, receiver.id)).rejects.toMatchObject({
			code: 'suggestion_not_found'
		} satisfies Partial<ServiceError>);
	});

	it('only unpublished states enter the flow; invisibility hides the source', async () => {
		const { o, receiver, outsider, dept } = await setup();

		// in-flight work cannot be suggested
		const busyTask = await service.createTask({ title: 'în lucru' }, o.id);
		const worker = await service.upsertVolunteer({ telegramId: 42 });
		await service.claimTask(busyTask.id, worker.id); // → working
		await expect(
			service.suggestTask(busyTask.id, 'department', dept.id, o.id)
		).rejects.toMatchObject({ code: 'task_not_idle' } satisfies Partial<ServiceError>);

		// an admin cannot suggest a task outside their own visibility
		const deptRooted = await service.createTask({ title: 'alțora' }, o.id);
		await service.suggestTask(deptRooted.id, 'department', dept.id, o.id);
		await service.decideSuggestion(deptRooted.id, true, receiver.id); // published into dept
		await expect(
			service.suggestTask(deptRooted.id, 'department', dept.id, outsider.id)
		).rejects.toMatchObject({ code: 'task_not_found' } satisfies Partial<ServiceError>);
	});

	it('listSuggestions: audience = my proposals + pending targeting my scopes', async () => {
		const { o, receiver, outsider, dept } = await setup();
		const task = await service.createTask({ title: 't' }, o.id);
		await service.suggestTask(task.id, 'department', dept.id, o.id);

		const asReceiver = await service.listSuggestions(
			(await service.loadActorContext(receiver.id))!
		);
		expect(asReceiver.map((s) => s.task.id)).toEqual([task.id]);
		expect(asReceiver[0].suggestion.targetName).toBe('Dezvoltare');

		const asOutsider = await service.listSuggestions(
			(await service.loadActorContext(outsider.id))!
		);
		expect(asOutsider).toEqual([]);

		// owner is receiver of everything
		const asOwner = await service.listSuggestions((await service.loadActorContext(o.id))!);
		expect(asOwner.map((s) => s.task.id)).toEqual([task.id]);
	});
});

describe('shared tasks (Robotyaga §5.2)', () => {
	let service: TaskService;
	let client: ReturnType<typeof createClient>;
	let dbUrl: string;

	beforeEach(async () => {
		dbUrl = `file:${process.cwd()}/../../tmp/opencode/atbot-share-${Date.now()}-${Math.random().toString(36).slice(2)}.db`;
		await runMigrations(dbUrl);
		client = createClient({ url: dbUrl });
		service = new TaskService(drizzle(client, { schema }));
	});

	async function setup() {
		await service.bootstrapOwner(1);
		const o = (await service.getVolunteerByTelegramId(1))!;
		const adminX = await service.upsertVolunteer({ telegramId: 77 });
		await service.setRole(adminX.id, 'administrator', o.id);
		const outsider = await service.upsertVolunteer({ telegramId: 78 });
		await service.setRole(outsider.id, 'administrator', o.id);
		const mX = await service.upsertVolunteer({ telegramId: 42 });
		const mY = await service.upsertVolunteer({ telegramId: 43 });
		const deptX = await service.createDepartment('Dezvoltare', o.id);
		const deptY = await service.createDepartment('Comunicare', o.id);
		await service.addDepartmentMember(deptX.id, adminX.id, o.id);
		await service.addDepartmentMember(deptX.id, mX.id, o.id);
		await service.addDepartmentMember(deptY.id, mY.id, o.id);

		// a dept-X-rooted task, born through a dept-bound chat (§10 producer)
		const chat = await service.registerGroup({ chatId: -1001, title: 'X chat' });
		await service.updateGroup(chat.id, { linkKind: 'department', linkId: deptX.id });
		const task = await service.createTask({ title: 'a x', groupChatId: -1001 }, o.id);
		return { o, adminX, outsider, mX, mY, deptX, deptY, task };
	}

	it('sharing grants read-only visibility; only the owning department accepts', async () => {
		const { o, mX, mY, deptY, task } = await setup();
		const mYctx = (await service.loadActorContext(mY.id))!;

		// before: Y cannot even see it
		expect(await service.getTask(task.id, mYctx)).toBeNull();

		await service.shareTask(task.id, deptY.id, o.id);
		const seen = await service.getTask(task.id, mYctx);
		expect(seen).not.toBeNull();
		expect(seen?.shares.map((s) => s.departmentId)).toEqual([deptY.id]);
		expect(seen?.shares[0].departmentName).toBe('Comunicare');
		expect((await service.listTasksForVolunteer(mY.id)).tasks.map((t) => t.id)).toContain(task.id);

		// Y may use it in blocking relations — visibility (added above) is the
		// only gate for dependency edges, so this works by construction.
		// Y cannot accept it
		await expect(service.claimTask(task.id, mY.id)).rejects.toMatchObject({
			code: 'forbidden'
		} satisfies Partial<ServiceError>);
		// Y cannot edit it
		await expect(service.updateTask(task.id, mY.id, { title: 'preluat' })).rejects.toMatchObject({
			code: 'forbidden'
		} satisfies Partial<ServiceError>);

		// X members can accept
		const claimed = await service.claimTask(task.id, mX.id);
		expect(claimed.status).toBe('working');
		expect((await service.getTask(task.id))?.assigneeIds).toContain(mX.id);
	});

	it('only the owning department shares and revokes; shares re-share idempotently', async () => {
		const { o, adminX, outsider, deptX, deptY, task } = await setup();

		// non-owning admins cannot share
		await expect(service.shareTask(task.id, deptY.id, outsider.id)).rejects.toMatchObject({
			code: 'forbidden'
		} satisfies Partial<ServiceError>);

		// the owning dept's own admin CAN (setup put adminX in deptX)
		const shared = await service.shareTask(task.id, deptY.id, adminX.id);
		expect(shared.map((s) => s.departmentId)).toEqual([deptY.id]);

		// re-share while active = no duplicate
		await service.shareTask(task.id, deptY.id, o.id);
		expect((await service.getTask(task.id))?.shares).toHaveLength(1);

		// self-share and non-dept roots are refused
		await expect(service.shareTask(task.id, deptX.id, o.id)).rejects.toMatchObject({
			code: 'invalid_target'
		} satisfies Partial<ServiceError>);
		const globalTask = await service.createTask({ title: 'global' }, o.id);
		await expect(service.shareTask(globalTask.id, deptY.id, o.id)).rejects.toMatchObject({
			code: 'invalid_target'
		} satisfies Partial<ServiceError>);
		await expect(service.shareTask(task.id, 9999, o.id)).rejects.toMatchObject({
			code: 'department_not_found'
		} satisfies Partial<ServiceError>);

		// revoke empties the list and re-locks Y out; re-share reopens
		const mY = await service.upsertVolunteer({ telegramId: 43 });
		const mYctx = (await service.loadActorContext(mY.id))!;
		expect(await service.getTask(task.id, mYctx)).not.toBeNull();
		await service.revokeShare(task.id, deptY.id, adminX.id);
		expect((await service.getTask(task.id))?.shares).toHaveLength(0);
		expect(await service.getTask(task.id, mYctx)).toBeNull();
		await expect(service.claimTask(task.id, mY.id)).rejects.toMatchObject({
			code: 'task_not_found'
		} satisfies Partial<ServiceError>);

		await service.shareTask(task.id, deptY.id, o.id);
		expect(await service.getTask(task.id, mYctx)).not.toBeNull();
	});

	it('receiver members wire blocking edges onto shared tasks; strangers cannot (§5.2)', async () => {
		const { o, outsider, mY, deptY, task } = await setup();
		// a task in Y that mY actually carries (claimed)
		const yChat = await service.registerGroup({ chatId: -1002, title: 'Y' });
		await service.updateGroup(yChat.id, { linkKind: 'department', linkId: deptY.id });
		const yTask = await service.createTask({ title: 'al y-ului', groupChatId: -1002 }, o.id);
		await service.claimTask(yTask.id, mY.id);
		await service.shareTask(task.id, deptY.id, o.id);

		// Y member: sees the shared blocker + carries yTask → edge allowed
		await service.addDependency(yTask.id, task.id, mY.id);

		// not assigned and not editable → refused
		const bystander = await service.upsertVolunteer({ telegramId: 44 });
		await service.addDepartmentMember(deptY.id, bystander.id, o.id);
		await expect(service.addDependency(yTask.id, task.id, bystander.id)).rejects.toMatchObject({
			code: 'forbidden'
		} satisfies Partial<ServiceError>);

		// referencing a task outside the viewer's world → not found
		// (setup's chat -1001 is bound to deptX — hidden from Y members)
		const hidden = await service.createTask({ title: 'ascuns', groupChatId: -1001 }, o.id);
		await expect(service.addDependency(yTask.id, hidden.id, mY.id)).rejects.toMatchObject({
			code: 'task_not_found'
		} satisfies Partial<ServiceError>);

		// outsiders cannot edit Y's task either
		await expect(service.addDependency(yTask.id, task.id, outsider.id)).rejects.toMatchObject({
			code: 'forbidden'
		} satisfies Partial<ServiceError>);
	});
});

describe('notification preferences (Robotyaga §8/§9)', () => {
	let service: TaskService;
	let dbUrl: string;

	beforeEach(async () => {
		dbUrl = `file:${process.cwd()}/../../tmp/opencode/atbot-prefs-${Date.now()}-${Math.random().toString(36).slice(2)}.db`;
		await runMigrations(dbUrl);
		const client = createClient({ url: dbUrl });
		service = new TaskService(drizzle(client, { schema }));
	});

	async function owner() {
		await service.bootstrapOwner(1);
		return (await service.getVolunteerByTelegramId(1))!;
	}

	const queued = async () =>
		(await service.pendingNotifications()).map((n) => n.volunteerId).sort((a, b) => a - b);

	it('a plain member writes their own override and it drives discovery', async () => {
		const o = await owner();
		const m = await service.upsertVolunteer({ telegramId: 42 });
		const dept = await service.createDepartment('Dezvoltare', o.id);
		await service.addDepartmentMember(dept.id, m.id, o.id);
		const chat = await service.registerGroup({ chatId: -1001, title: 'D' });
		await service.updateGroup(chat.id, { linkKind: 'department', linkId: dept.id });

		// no role gate: the member sets it themselves
		let mine = await service.setNotificationOverride(
			{ scopeKind: 'department', scopeId: dept.id },
			'all',
			m.id
		);
		expect(mine).toEqual([{ scopeKind: 'department', scopeId: dept.id, mode: 'all' }]);

		// §9 bridge: NORMAL dept task now reaches them (default would be silent)
		await service.createTask({ title: 'cald', groupChatId: -1001 }, o.id);
		expect(await queued()).toEqual([m.id]);

		// clearing returns to the urgent-only default
		await service.markNotificationsSent((await service.pendingNotifications()).map((n) => n.id));
		mine = await service.setNotificationOverride(
			{ scopeKind: 'department', scopeId: dept.id },
			null,
			m.id
		);
		expect(mine).toEqual([]);
		await service.createTask({ title: 'din nou', groupChatId: -1001 }, o.id);
		expect(await queued()).toEqual([]);
	});

	it('re-setting a scope upserts a single row; overrides are personal', async () => {
		const o = await owner();
		const m1 = await service.upsertVolunteer({ telegramId: 42 });
		const m2 = await service.upsertVolunteer({ telegramId: 43 });
		const project = await service.createProject({ title: 'Campanie' }, o.id);

		await service.setNotificationOverride(
			{ scopeKind: 'project', scopeId: project.id },
			'all',
			m1.id
		);
		await service.setNotificationOverride(
			{ scopeKind: 'project', scopeId: project.id },
			'none',
			m1.id
		);
		const mine = await service.listMyOverrides(m1.id);
		expect(mine).toEqual([{ scopeKind: 'project', scopeId: project.id, mode: 'none' }]);
		expect(await service.listMyOverrides(m2.id)).toEqual([]); // personal only
	});

	it('validates override targets', async () => {
		const o = await owner();
		await expect(
			service.setNotificationOverride({ scopeKind: 'department', scopeId: 9999 }, 'all', o.id)
		).rejects.toMatchObject({ code: 'department_not_found' } satisfies Partial<ServiceError>);
		await expect(
			service.setNotificationOverride({ scopeKind: 'project', scopeId: 9999 }, 'all', o.id)
		).rejects.toMatchObject({ code: 'project_not_found' } satisfies Partial<ServiceError>);
		await expect(
			service.setNotificationOverride({ scopeKind: 'department' }, 'all', o.id)
		).rejects.toMatchObject({ code: 'invalid_target' } satisfies Partial<ServiceError>);
		await expect(
			service.setNotificationOverride({ scopeKind: 'tag', tag: '   ' }, 'all', o.id)
		).rejects.toMatchObject({ code: 'invalid_target' } satisfies Partial<ServiceError>);
	});

	it('tag follow auto-creates the global registry row; clear keeps it (D4/D17)', async () => {
		const o = await owner();
		const m = await service.upsertVolunteer({ telegramId: 42 });

		let mine = await service.setNotificationOverride(
			{ scopeKind: 'tag', tag: 'drumeție' },
			'all',
			m.id
		);
		let registry = (await service.listTags()).filter((t) => t.name === 'drumeție');
		expect(registry).toHaveLength(1);
		expect(registry[0].scopeKind).toBe('global');
		expect(registry[0].scopeId).toBe(0);
		expect(mine).toEqual([{ scopeKind: 'tag', scopeId: registry[0].id, mode: 'all' }]);

		// §9 bridge: a NORMAL global task with the followed tag reaches them
		await service.createTask({ title: 'pe poteca', tags: ['drumeție'] }, o.id);
		expect(await queued()).toEqual([m.id]);
		await service.markNotificationsSent((await service.pendingNotifications()).map((n) => n.id));

		// re-follow reuses the same row
		await service.setNotificationOverride({ scopeKind: 'tag', tag: 'drumeție' }, 'all', m.id);
		registry = (await service.listTags()).filter((t) => t.name === 'drumeție');
		expect(registry).toHaveLength(1);

		// clearing drops the override but keeps the registry row
		mine = await service.setNotificationOverride({ scopeKind: 'tag', tag: 'drumeție' }, null, m.id);
		expect(mine).toEqual([]);
		expect((await service.listTags()).filter((t) => t.name === 'drumeție')).toHaveLength(1);

		// clearing an unknown tag is a no-op, not an error
		await expect(
			service.setNotificationOverride({ scopeKind: 'tag', tag: 'necunoscută' }, null, m.id)
		).resolves.toEqual([]);
	});
});

describe('tag governance (Robotyaga §8/D17)', () => {
	let service: TaskService;
	let client: ReturnType<typeof createClient>;
	let dbUrl: string;

	beforeEach(async () => {
		dbUrl = `file:${process.cwd()}/../../tmp/opencode/atbot-tags-${Date.now()}-${Math.random().toString(36).slice(2)}.db`;
		await runMigrations(dbUrl);
		client = createClient({ url: dbUrl });
		service = new TaskService(drizzle(client, { schema }));
	});

	async function owner() {
		await service.bootstrapOwner(1);
		return (await service.getVolunteerByTelegramId(1))!;
	}

	it('createTag: global for admins, dept tags only for that dept own admins (D17)', async () => {
		const o = await owner();
		const admin = await service.upsertVolunteer({ telegramId: 77 });
		await service.setRole(admin.id, 'administrator', o.id);
		const other = await service.upsertVolunteer({ telegramId: 78 });
		await service.setRole(other.id, 'administrator', o.id);
		const member = await service.upsertVolunteer({ telegramId: 42 });

		// global: admins yes, members no
		const g = await service.createTag({ name: 'nuntă', scopeKind: 'global' }, admin.id);
		expect(g.scopeKind).toBe('global');
		expect(g.scopeId).toBe(0);
		await expect(
			service.createTag({ name: 'nuntă2', scopeKind: 'global' }, member.id)
		).rejects.toMatchObject({ code: 'forbidden' } satisfies Partial<ServiceError>);

		// dept tags: only that dept own admin (other admin excluded)
		const dept = await service.createDepartment('Dezvoltare', o.id);
		await service.addDepartmentMember(dept.id, admin.id, o.id);
		const d = await service.createTag(
			{ name: 'oncall', scopeKind: 'department', scopeId: dept.id },
			admin.id
		);
		expect(d.scopeKind).toBe('department');
		expect(d.scopeId).toBe(dept.id);
		await expect(
			service.createTag({ name: 'oncall2', scopeKind: 'department', scopeId: dept.id }, other.id)
		).rejects.toMatchObject({ code: 'forbidden' } satisfies Partial<ServiceError>);
		await expect(
			service.createTag({ name: 'x', scopeKind: 'department', scopeId: 9999 }, admin.id)
		).rejects.toMatchObject({ code: 'department_not_found' } satisfies Partial<ServiceError>);

		// duplicates are per scope: same name at another scope is fine
		await expect(
			service.createTag({ name: 'nuntă', scopeKind: 'department', scopeId: dept.id }, admin.id)
		).resolves.toMatchObject({ name: 'nuntă' });
		await expect(
			service.createTag({ name: 'nuntă', scopeKind: 'global' }, admin.id)
		).rejects.toMatchObject({ code: 'tag_exists' } satisfies Partial<ServiceError>);
	});

	it('createTag: project tags for the lead; archived projects rejected', async () => {
		const o = await owner();
		const lead = await service.upsertVolunteer({ telegramId: 42 });
		const project = await service.createProject({ title: 'Campanie' }, o.id);
		// creator is auto-seeded as lead; make a plain member the lead instead
		await client.execute(`DELETE FROM project_leads WHERE project_id = ${project.id}`);
		await client.execute(
			`INSERT INTO project_leads (project_id, member_id, created_at) VALUES (${project.id}, ${lead.id}, '2026-01-01T00:00:00.000Z')`
		);

		const t = await service.createTag(
			{ name: 'buget', scopeKind: 'project', scopeId: project.id },
			lead.id
		);
		expect(t.scopeKind).toBe('project');
		await expect(
			service.createTag({ name: 'x', scopeKind: 'project', scopeId: 9999 }, lead.id)
		).rejects.toMatchObject({ code: 'project_not_found' } satisfies Partial<ServiceError>);
		await service.updateProject(project.id, { status: 'archived' });
		await expect(
			service.createTag({ name: 'y', scopeKind: 'project', scopeId: project.id }, o.id)
		).rejects.toMatchObject({ code: 'project_archived' } satisfies Partial<ServiceError>);
	});

	it('creatableTagScopes mirrors the engine per actor', async () => {
		const o = await owner();
		const admin = await service.upsertVolunteer({ telegramId: 77 });
		await service.setRole(admin.id, 'administrator', o.id);
		const member = await service.upsertVolunteer({ telegramId: 42 });
		const deptA = await service.createDepartment('A', o.id);
		const deptB = await service.createDepartment('B', o.id);
		await service.addDepartmentMember(deptA.id, admin.id, o.id);
		const project = await service.createProject({ title: 'Campanie' }, o.id);
		await client.execute(
			`INSERT INTO project_leads (project_id, member_id, created_at) VALUES (${project.id}, ${member.id}, '2026-01-01T00:00:00.000Z')`
		);

		// owner: everything
		const ownerScopes = (await service.creatableTagScopes(o.id)).map((s) => s.value);
		expect(ownerScopes).toEqual([
			'global',
			`department:${deptA.id}`,
			`department:${deptB.id}`,
			`project:${project.id}`
		]);

		// admin: global + own dept — plus the unlinked project via the D8
		// transition rule (admins keep rights on projects until dept links exist)
		const adminScopes = (await service.creatableTagScopes(admin.id)).map((s) => s.value);
		expect(adminScopes).toEqual(['global', `department:${deptA.id}`, `project:${project.id}`]);

		// plain member who leads the project: only that project
		const memberScopes = (await service.creatableTagScopes(member.id)).map((s) => s.value);
		expect(memberScopes).toEqual([`project:${project.id}`]);
	});

	it('listTagsWithStats resolves scope titles and follower counts', async () => {
		const o = await owner();
		const follower = await service.upsertVolunteer({ telegramId: 42 });
		const dept = await service.createDepartment('Dezvoltare', o.id);
		await service.createTag({ name: 'globală', scopeKind: 'global' }, o.id);
		await service.createTag({ name: 'oncall', scopeKind: 'department', scopeId: dept.id }, o.id);
		await service.setNotificationOverride({ scopeKind: 'tag', tag: 'globală' }, 'all', follower.id);

		const stats = await service.listTagsWithStats();
		const glob = stats.find((t) => t.name === 'globală')!;
		const deptTag = stats.find((t) => t.name === 'oncall')!;
		expect(glob.scopeKind).toBe('global');
		expect(glob.scopeName).toBeNull();
		expect(glob.followers).toBe(1);
		expect(deptTag.scopeKind).toBe('department');
		expect(deptTag.scopeName).toBe('Dezvoltare');
		expect(deptTag.followers).toBe(0);
	});

	it('admin task writes auto-register global tags; scoped taskmasters do not (D17)', async () => {
		const o = await owner();
		const admin = await service.upsertVolunteer({ telegramId: 77 });
		await service.setRole(admin.id, 'administrator', o.id);

		// admin createTask + updateTask register names
		const t = await service.createTask(
			{ title: 'vânătoare', tags: ['vânătoare', 'rare'] },
			admin.id
		);
		let names = (await service.listTags()).map((x) => x.name);
		expect(names).toEqual(expect.arrayContaining(['vânătoare', 'rare']));
		await service.updateTask(t.id, admin.id, { tags: ['vânătoare', 'plus', 'altceva'] });
		names = (await service.listTags()).map((x) => x.name);
		expect(names).toEqual(expect.arrayContaining(['plus', 'altceva']));

		// a scoped taskmaster's tags store on the task but never the registry
		const master = await service.upsertVolunteer({ telegramId: 42 });
		const project = await service.createProject({ title: 'Campanie' }, o.id);
		await client.execute(
			`INSERT INTO taskmaster_scopes (member_id, scope_kind, scope_id, created_at) VALUES (${master.id}, 'project', ${project.id}, '2026-01-01T00:00:00.000Z')`
		);
		const scoped = await service.createTask(
			{ title: 'secretar', projectId: project.id, tags: ['secretar'] },
			master.id
		);
		expect(scoped.tags).toEqual(['secretar']);
		names = (await service.listTags()).map((x) => x.name);
		expect(names).not.toContain('secretar');
	});
});

describe('project governance (Robotyaga §7)', () => {
	let service: TaskService;
	let dbUrl: string;

	beforeEach(async () => {
		dbUrl = `file:${process.cwd()}/../../tmp/opencode/atbot-gov-${Date.now()}-${Math.random().toString(36).slice(2)}.db`;
		await runMigrations(dbUrl);
		const client = createClient({ url: dbUrl });
		service = new TaskService(drizzle(client, { schema }));
	});

	async function setup() {
		await service.bootstrapOwner(1);
		const o = (await service.getVolunteerByTelegramId(1))!;
		const admin = await service.upsertVolunteer({ telegramId: 77 });
		await service.setRole(admin.id, 'administrator', o.id);
		const member = await service.upsertVolunteer({ telegramId: 42 });
		const dept = await service.createDepartment('Dezvoltare', o.id);
		const project = await service.createProject({ title: 'Campanie' }, o.id);
		return { o, admin, member, dept, project };
	}

	it('department scope requires a link; the engine gates scope edits', async () => {
		const { o, admin, member, dept, project } = await setup();

		await expect(
			service.updateProject(project.id, { scope: 'department' }, o.id)
		).rejects.toMatchObject({ code: 'invalid_target' } satisfies Partial<ServiceError>);

		const ids = await service.linkProjectDepartment(project.id, dept.id, o.id);
		expect(ids).toEqual([dept.id]);
		const scoped = await service.updateProject(project.id, { scope: 'department' }, o.id);
		expect(scoped.scope).toBe('department');

		// join eligibility flips with the scope (§7/D15): outsiders refused
		await expect(service.followProject(project.id, member.id)).rejects.toMatchObject({
			code: 'forbidden'
		} satisfies Partial<ServiceError>);
		await service.addDepartmentMember(dept.id, member.id, o.id);
		await service.followProject(project.id, member.id); // dept member: eligible

		// plain members never edit project data
		await expect(
			service.updateProject(project.id, { scope: 'global' }, member.id)
		).rejects.toMatchObject({ code: 'forbidden' } satisfies Partial<ServiceError>);
		// …the admin in no linked dept neither (strict side of D8)
		await expect(
			service.updateProject(project.id, { scope: 'global' }, admin.id)
		).rejects.toMatchObject({ code: 'forbidden' } satisfies Partial<ServiceError>);
	});

	it('the first department link flips D8 from transition to strict for admins', async () => {
		const { o, admin, member, dept, project } = await setup();

		// unlinked (pre-department era): any admin edits project data
		const renamed = await service.updateProject(project.id, { title: 'Redenumit' }, admin.id);
		expect(renamed.title).toBe('Redenumit');
		// …and may appoint the first leadership (transition) — to someone else,
		// so the admin's own rights can be tested against the flip below
		const seeded = await service.addProjectLead(project.id, member.id, admin.id);
		expect(seeded.map((l) => l.id)).toContain(member.id);

		// link it to a department the admin does NOT belong to → strict now
		await service.linkProjectDepartment(project.id, dept.id, o.id);
		await expect(
			service.updateProject(project.id, { title: 'Iar' }, admin.id)
		).rejects.toMatchObject({ code: 'forbidden' } satisfies Partial<ServiceError>);
		await expect(service.addProjectLead(project.id, o.id, admin.id)).rejects.toMatchObject({
			code: 'forbidden'
		} satisfies Partial<ServiceError>);

		// the owner (lead + supremacy) keeps control
		const ok = await service.updateProject(project.id, { title: 'Stabil' }, o.id);
		expect(ok.title).toBe('Stabil');
	});

	it('unlinking: last link of a dept-scoped project is protected; links are idempotent', async () => {
		const { o, dept, project } = await setup();

		// double-link stays a single row
		await service.linkProjectDepartment(project.id, dept.id, o.id);
		expect(await service.linkProjectDepartment(project.id, dept.id, o.id)).toEqual([dept.id]);

		await service.updateProject(project.id, { scope: 'department' }, o.id);
		await expect(service.unlinkProjectDepartment(project.id, dept.id, o.id)).rejects.toMatchObject({
			code: 'invalid_target'
		} satisfies Partial<ServiceError>);

		// scope back to global → the last link may go
		await service.updateProject(project.id, { scope: 'global' }, o.id);
		expect(await service.unlinkProjectDepartment(project.id, dept.id, o.id)).toEqual([]);
		// unlinking again is a silent no-op
		expect(await service.unlinkProjectDepartment(project.id, dept.id, o.id)).toEqual([]);
	});

	it('leads: administrators appoint, leads may leave but not replace each other', async () => {
		const { o, admin, member, project } = await setup();

		// owner appoints a plain member as lead
		const leads = await service.addProjectLead(project.id, member.id, o.id);
		expect(leads.map((l) => l.id)).toContain(member.id);
		// duplicate appointment is idempotent
		const again = await service.addProjectLead(project.id, member.id, o.id);
		expect(again.filter((l) => l.id === member.id)).toHaveLength(1);

		// plain members appoint nobody
		await expect(service.addProjectLead(project.id, o.id, member.id)).rejects.toMatchObject({
			code: 'forbidden'
		} satisfies Partial<ServiceError>);
		// nonexistent targets fail loudly
		await expect(service.addProjectLead(project.id, 9999, o.id)).rejects.toMatchObject({
			code: 'volunteer_not_found'
		} satisfies Partial<ServiceError>);

		// the appointed lead may LEAVE (self-removal)…
		const afterLeave = await service.removeProjectLead(project.id, member.id, member.id);
		expect(afterLeave.map((l) => l.id)).not.toContain(member.id);
		// …but leads never remove EACH OTHER — only owner/linked admins do
		await service.addProjectLead(project.id, member.id, o.id);
		await service.addProjectLead(project.id, admin.id, o.id);
		await expect(service.removeProjectLead(project.id, admin.id, member.id)).rejects.toMatchObject({
			code: 'forbidden'
		} satisfies Partial<ServiceError>);
		expect(
			(await service.removeProjectLead(project.id, member.id, o.id)).map((l) => l.id)
		).not.toContain(member.id);
	});

	it('listProjects exposes canJoin per scope (eligibility, not power)', async () => {
		const { o, member, dept, project } = await setup();

		// global scope: anyone may join
		let summary = (await service.listProjects(member.id)).find((p) => p.id === project.id)!;
		expect(summary.canJoin).toBe(true);

		await service.linkProjectDepartment(project.id, dept.id, o.id);
		await service.updateProject(project.id, { scope: 'department' }, o.id);

		// dept-scoped: only members of the linked dept — the owner is NOT a
		// member (eligibility is not power; they grant themselves membership)
		summary = (await service.listProjects(member.id)).find((p) => p.id === project.id)!;
		expect(summary.canJoin).toBe(false);
		await service.addDepartmentMember(dept.id, member.id, o.id);
		summary = (await service.listProjects(member.id)).find((p) => p.id === project.id)!;
		expect(summary.canJoin).toBe(true);
		expect((await service.listProjects(o.id)).find((p) => p.id === project.id)!.canJoin).toBe(
			false
		);
	});
});
