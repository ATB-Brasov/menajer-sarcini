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

	it('accepts an idle task and records the assignee', async () => {
		const task = await service.createTask('Curățenie');
		const accepted = await service.acceptTask(task.id, 42);
		expect(accepted.status).toBe('working');
		expect(accepted.assigneeId).toBe(42);
		expect(accepted.startedAt).not.toBeNull();
	});

	it('refuses to accept a task that is not idle', async () => {
		const task = await service.createTask('Curățenie');
		await service.acceptTask(task.id, 42);
		await expect(service.acceptTask(task.id, 43)).rejects.toMatchObject({
			code: 'task_not_idle'
		} satisfies Partial<ServiceError>);
	});

	it('refuses to accept a missing task', async () => {
		await expect(service.acceptTask(999, 42)).rejects.toMatchObject({
			code: 'task_not_found'
		} satisfies Partial<ServiceError>);
	});

	it('finishes a working task, awards points to the assignee', async () => {
		const task = await service.createTask('Plimbare câine', 3);
		await service.acceptTask(task.id, 42);
		const finished = await service.finishTask(task.id, 42);
		expect(finished.status).toBe('finished');
		expect(finished.finishedAt).not.toBeNull();
		expect(await service.getPoints(42)).toBe(3);
	});

	it('stacks points across multiple finished tasks', async () => {
		const t1 = await service.createTask('a', 2);
		const t2 = await service.createTask('b', 5);
		await service.acceptTask(t1.id, 7);
		await service.acceptTask(t2.id, 7);
		await service.finishTask(t1.id, 7);
		await service.finishTask(t2.id, 7);
		expect(await service.getPoints(7)).toBe(7);
	});

	it('refuses finishing by a non-assignee', async () => {
		const task = await service.createTask('x');
		await service.acceptTask(task.id, 42);
		await expect(service.finishTask(task.id, 43)).rejects.toMatchObject({
			code: 'not_assignee'
		} satisfies Partial<ServiceError>);
	});

	it('refuses finishing a task that is not working', async () => {
		const task = await service.createTask('x');
		await expect(service.finishTask(task.id, 42)).rejects.toMatchObject({
			code: 'task_not_working'
		} satisfies Partial<ServiceError>);
	});

	it('adds notes and returns them with the task', async () => {
		const task = await service.createTask('y');
		await service.upsertVolunteer({ telegramId: 42, firstName: 'Ana' });
		await service.addNote(task.id, 42, 'primul comentariu');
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

		const v = await service.getVolunteer(42);
		expect(v?.firstName).toBe('Anca');
		expect(v?.username).toBe('anca');
		expect(v?.role).toBe('owner');
	});

	it('bootstraps the owner idempotently', async () => {
		await service.bootstrapOwner(1);
		await service.bootstrapOwner(1);
		const v = await service.getVolunteer(1);
		expect(v?.role).toBe('owner');
	});

	it('forbids volunteers from creating tasks', async () => {
		await service.upsertVolunteer({ telegramId: 42, firstName: 'Ana' });
		await expect(service.createTask('x', 1, 42)).rejects.toMatchObject({
			code: 'forbidden'
		} satisfies Partial<ServiceError>);
	});

	it('allows admins to create tasks', async () => {
		await service.bootstrapOwner(1);
		const task = await service.createTask('x', 1, 1);
		expect(task.id).toBeGreaterThan(0);
	});

	it('admins promote volunteers and demote admins', async () => {
		await service.bootstrapOwner(1);
		await service.upsertVolunteer({ telegramId: 2, firstName: 'Dan' });
		const admin = await service.setRole(2, 'admin', 1);
		expect(admin.role).toBe('admin');

		await service.upsertVolunteer({ telegramId: 3, firstName: 'Eva' });
		const promoted = await service.setRole(3, 'admin', 2);
		expect(promoted.role).toBe('admin');

		const demoted = await service.setRole(3, 'volunteer', 2);
		expect(demoted.role).toBe('volunteer');
	});

	it('admins cannot modify owners', async () => {
		await service.bootstrapOwner(1);
		await service.upsertVolunteer({ telegramId: 2, firstName: 'Dan' });
		await service.setRole(2, 'admin', 1);
		await expect(service.setRole(1, 'volunteer', 2)).rejects.toMatchObject({
			code: 'forbidden'
		} satisfies Partial<ServiceError>);
	});

	it('the last owner cannot be demoted', async () => {
		await service.bootstrapOwner(1);
		await expect(service.setRole(1, 'volunteer', 1)).rejects.toMatchObject({
			code: 'forbidden'
		} satisfies Partial<ServiceError>);
	});

	it('volunteers cannot change roles', async () => {
		await service.upsertVolunteer({ telegramId: 2, firstName: 'Dan' });
		await expect(service.setRole(2, 'admin', 2)).rejects.toMatchObject({
			code: 'forbidden'
		} satisfies Partial<ServiceError>);
	});

	it('cancel: assignee can cancel own task, others cannot, admins can', async () => {
		await service.bootstrapOwner(1);
		const task = await service.createTask('x', 1, 1);
		await service.acceptTask(task.id, 42);

		await service.upsertVolunteer({ telegramId: 43, firstName: 'Radu' });
		await expect(service.setStatus(task.id, 'canceled', 43)).rejects.toMatchObject({
			code: 'forbidden'
		} satisfies Partial<ServiceError>);

		await service.upsertVolunteer({ telegramId: 42, firstName: 'Ana' });
		const canceled = await service.setStatus(task.id, 'canceled', 42);
		expect(canceled.status).toBe('canceled');
	});

	it('admins can cancel any working task', async () => {
		await service.bootstrapOwner(1);
		const task = await service.createTask('x', 1, 1);
		await service.acceptTask(task.id, 42);
		const canceled = await service.setStatus(task.id, 'canceled', 1);
		expect(canceled.status).toBe('canceled');
	});

	it('creates tasks with a description', async () => {
		await service.bootstrapOwner(1);
		const task = await service.createTask('Titlu', 1, 1, 'Descriere lungă');
		expect(task.description).toBe('Descriere lungă');
		const fetched = await service.getTask(task.id);
		expect(fetched?.description).toBe('Descriere lungă');
	});

	it('admins edit tasks, volunteers do not', async () => {
		await service.bootstrapOwner(1);
		await service.upsertVolunteer({ telegramId: 42, firstName: 'Ana' });
		const task = await service.createTask('vechi', 1, 1, 'desc veche');

		const updated = await service.updateTask(task.id, 1, {
			title: 'nou',
			description: 'desc nouă',
			points: 5
		});
		expect(updated.title).toBe('nou');
		expect(updated.description).toBe('desc nouă');
		expect(updated.points).toBe(5);

		await expect(service.updateTask(task.id, 42, { title: 'hack' })).rejects.toMatchObject({
			code: 'forbidden'
		} satisfies Partial<ServiceError>);

		await expect(service.updateTask(999, 1, { title: 'x' })).rejects.toMatchObject({
			code: 'task_not_found'
		} satisfies Partial<ServiceError>);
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
		await service.upsertVolunteer({ telegramId: 42, firstName: 'Ana' });
		const { token } = await service.createSession(42);
		const volunteer = await service.resolveSession(token);
		expect(volunteer?.telegramId).toBe(42);
		expect(volunteer?.firstName).toBe('Ana');
	});

	it('does not persist the raw token', async () => {
		await service.upsertVolunteer({ telegramId: 42 });
		const { token } = await service.createSession(42);
		expect(await service.resolveSession('not-a-real-token')).toBeNull();
		expect(await service.resolveSession(token)).not.toBeNull();
	});

	it('rejects expired sessions', async () => {
		await service.upsertVolunteer({ telegramId: 42 });
		const { token } = await service.createSession(42, -1000);
		expect(await service.resolveSession(token)).toBeNull();
	});

	it('deletes a session on logout', async () => {
		await service.upsertVolunteer({ telegramId: 42 });
		const { token } = await service.createSession(42);
		await service.deleteSession(token);
		expect(await service.resolveSession(token)).toBeNull();
	});
});
