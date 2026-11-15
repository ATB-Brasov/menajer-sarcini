import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createClient } from '@libsql/client';
import { runMigrations } from './migrate';

describe('runMigrations', () => {
	it('is idempotent — running twice does not throw', async () => {
		const dbUrl = `file:${process.cwd()}/../../tmp/opencode/atbot-migrate-${Date.now()}-${Math.random().toString(36).slice(2)}.db`;
		await runMigrations(dbUrl);
		await runMigrations(dbUrl);

		const client = createClient({ url: dbUrl });
		const tables = await client.execute(
			"SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
		);
		const names = tables.rows.map((r) => r.name as string).sort();
		expect(names).toEqual([
			'__drizzle_migrations',
			'chat_members',
			'groups',
			'notes',
			'notifications',
			'password_resets',
			'points_events',
			'project_followers',
			'projects',
			'sessions',
			'task_assignees',
			'task_candidates',
			'task_deps',
			'tasks',
			'volunteers'
		]);
		client.close();
	});

	it('0006 applies to a seeded v1 database and copies legacy assignees', async () => {
		const dbUrl = `file:${process.cwd()}/../../tmp/opencode/atbot-mig6-${Date.now()}-${Math.random().toString(36).slice(2)}.db`;
		const client = createClient({ url: dbUrl });

		// Seed the exact v1 shape (post-0005) with legacy data.
		await client.executeMultiple(`
			PRAGMA foreign_keys = ON;
			CREATE TABLE volunteers (id INTEGER PRIMARY KEY AUTOINCREMENT, telegram_id INTEGER, first_name TEXT, last_name TEXT, username TEXT, email TEXT, role TEXT NOT NULL DEFAULT 'volunteer', points INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT true, password_hash TEXT, must_set_password INTEGER NOT NULL DEFAULT false, created_at TEXT NOT NULL);
			CREATE UNIQUE INDEX volunteers_telegram_id_idx ON volunteers (telegram_id);
			CREATE UNIQUE INDEX volunteers_email_idx ON volunteers (email);
			CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, volunteer_id INTEGER NOT NULL REFERENCES volunteers(id), created_at TEXT NOT NULL, expires_at TEXT NOT NULL);
			CREATE TABLE tasks (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, description TEXT, status TEXT NOT NULL DEFAULT 'idle', points INTEGER NOT NULL DEFAULT 1, assignee_id INTEGER REFERENCES volunteers(id), deadline TEXT, started_at TEXT, finished_at TEXT, created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));
			CREATE TABLE notes (id INTEGER PRIMARY KEY AUTOINCREMENT, task_id INTEGER NOT NULL REFERENCES tasks(id), author_id INTEGER REFERENCES volunteers(id), text TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));
			CREATE TABLE groups (id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id INTEGER NOT NULL, title TEXT, department TEXT, default_tags TEXT, created_at TEXT NOT NULL);
			CREATE TABLE chat_members (chat_id INTEGER NOT NULL, user_id INTEGER NOT NULL, first_name TEXT, last_name TEXT, username TEXT, status TEXT NOT NULL DEFAULT 'member', updated_at TEXT NOT NULL, PRIMARY KEY (chat_id, user_id));
			ALTER TABLE tasks ADD COLUMN group_chat_id INTEGER;
			INSERT INTO volunteers (telegram_id, first_name, created_at) VALUES (42, 'Ana', '2026-01-01T00:00:00.000Z'), (43, 'Radu', '2026-01-01T00:00:00.000Z');
			INSERT INTO tasks (title, assignee_id, created_at) VALUES ('veche', 1, '2026-01-01T00:00:00.000Z'), ('fără responsabil', NULL, '2026-01-01T00:00:00.000Z');
		`);

		// Apply the 0006 migration SQL exactly as the migrator would.
		const sql = readFileSync(
			new URL('../../../../drizzle/0006_task_model_v2.sql', import.meta.url),
			'utf8'
		);
		await client.executeMultiple(
			sql
				.split('--> statement-breakpoint')
				.map((s) => s.trim())
				.filter(Boolean)
				.join(';\n')
		);

		const assignees = await client.execute('SELECT task_id, volunteer_id FROM task_assignees');
		expect(assignees.rows).toEqual([{ task_id: 1, volunteer_id: 1 }]);
		const cols = await client.execute('PRAGMA table_info(tasks)');
		const names = cols.rows.map((r) => r.name as string);
		for (const expected of [
			'urgency',
			'kind',
			'start_date',
			'parent_id',
			'project_id',
			'needed_assignees',
			'requires_approval',
			'recurrence',
			'tags',
			'reminded_at'
		]) {
			expect(names).toContain(expected);
		}
		// legacy points untouched, defaults backfilled
		const task = await client.execute('SELECT points, urgency, kind FROM tasks WHERE id = 1');
		expect(task.rows[0].points).toBe(1);
		expect(task.rows[0].urgency).toBe('normal');
		expect(task.rows[0].kind).toBe('task');
		client.close();
	});
});
