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
