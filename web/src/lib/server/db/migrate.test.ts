import { readFileSync, readdirSync } from 'node:fs';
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
			'department_members',
			'departments',
			'groups',
			'notes',
			'notification_overrides',
			'notifications',
			'organisations',
			'password_resets',
			'points_events',
			'project_departments',
			'project_followers',
			'project_leads',
			'project_members',
			'projects',
			'sessions',
			'tags',
			'task_assignees',
			'task_candidates',
			'task_deps',
			'task_shares',
			'task_suggestions',
			'taskmaster_scopes',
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

	it('0013 backfills org, authorship, root level and leads on a pre-foundation database', async () => {
		const dbUrl = `file:${process.cwd()}/../../tmp/opencode/atbot-mig13-${Date.now()}-${Math.random().toString(36).slice(2)}.db`;
		const client = createClient({ url: dbUrl });
		const asBatch = (sql: string) =>
			client.executeMultiple(
				// Exactly what libsql's migrate() does: FK enforcement off while
				// DDL/backfills run, restored afterwards — this is why the
				// org_id ALTERs (REFERENCES + non-NULL default) are legal.
				'PRAGMA foreign_keys=off;\n' +
					sql
						.split('--> statement-breakpoint')
						.map((s) => s.trim())
						.filter(Boolean)
						.join(';\n') +
					'\nPRAGMA foreign_keys=on;'
			);

		// 1. The whole chain up to 0012 on an empty DB = a live pre-Robotyaga instance.
		const drizzleDir = new URL('../../../../drizzle/', import.meta.url);
		const chain = readdirSync(drizzleDir)
			.filter((f) => f.endsWith('.sql') && f < '0013')
			.sort();
		for (const file of chain) await asBatch(readFileSync(new URL(file, drizzleDir), 'utf8'));

		// 2. Legacy-shaped data: an owner, a member, a project with a creator
		//    and two tasks — one rooted in the project, one without.
		await client.execute(
			`INSERT INTO volunteers (telegram_id, first_name, role, created_at) VALUES
			 (1, 'Owner', 'owner', '2026-01-01T00:00:00.000Z'),
			 (2, 'Ana', 'volunteer', '2026-01-01T00:00:00.000Z')`
		);
		await client.execute(
			`INSERT INTO projects (title, created_by, created_at) VALUES ('Campanie', 1, '2026-01-01T00:00:00.000Z')`
		);
		await client.execute(
			`INSERT INTO tasks (title, project_id) VALUES ('cu proiect', 1), ('fără proiect', NULL)`
		);

		// 3. Apply the foundation migration exactly as the migrator would.
		await asBatch(
			readFileSync(
				new URL('../../../../drizzle/0013_robotyaga_foundation.sql', import.meta.url),
				'utf8'
			)
		);

		// 4. Assertions: org row, authorship → owner, root by project, leads seed.
		const orgs = await client.execute('SELECT id FROM organisations');
		expect(orgs.rows).toEqual([{ id: 1 }]);

		const rooted = await client.execute(
			'SELECT created_by, root_kind, root_id FROM tasks WHERE id = 1'
		);
		expect(rooted.rows[0]).toEqual({ created_by: 1, root_kind: 'project', root_id: 1 });

		const plain = await client.execute(
			'SELECT created_by, root_kind, root_id FROM tasks WHERE id = 2'
		);
		expect(plain.rows[0]).toEqual({ created_by: 1, root_kind: 'global', root_id: null });

		const leads = await client.execute('SELECT project_id, member_id FROM project_leads');
		expect(leads.rows).toEqual([{ project_id: 1, member_id: 1 }]);

		client.close();
		// The whole chain up to 0013 runs as individual batches — slow under
		// parallel suite load, hence the explicit timeout.
	}, 30_000);

	it('0015 copies project followers into project membership', async () => {
		const dbUrl = `file:${process.cwd()}/../../tmp/opencode/atbot-mig15-${Date.now()}-${Math.random().toString(36).slice(2)}.db`;
		const client = createClient({ url: dbUrl });
		const asBatch = (sql: string) =>
			client.executeMultiple(
				'PRAGMA foreign_keys=off;\n' +
					sql
						.split('--> statement-breakpoint')
						.map((s) => s.trim())
						.filter(Boolean)
						.join(';\n') +
					'\nPRAGMA foreign_keys=on;'
			);

		// The chain up to (excluding) 0015 = a live pre-membership DB.
		const drizzleDir = new URL('../../../../drizzle/', import.meta.url);
		for (const file of readdirSync(drizzleDir)
			.filter((f) => f.endsWith('.sql') && f < '0015')
			.sort())
			await asBatch(readFileSync(new URL(file, drizzleDir), 'utf8'));

		await client.execute(
			`INSERT INTO volunteers (telegram_id, role, created_at) VALUES (42, 'member', '2026-01-01T00:00:00.000Z')`
		);
		await client.execute(
			`INSERT INTO projects (title, created_at) VALUES ('Veche', '2026-01-01T00:00:00.000Z')`
		);
		await client.execute(
			`INSERT INTO project_followers (project_id, volunteer_id, created_at) VALUES (1, 1, '2026-01-01T00:00:00.000Z')`
		);

		await asBatch(
			readFileSync(
				new URL('../../../../drizzle/0015_project_membership.sql', import.meta.url),
				'utf8'
			)
		);

		const members = await client.execute('SELECT project_id, member_id FROM project_members');
		expect(members.rows).toEqual([{ project_id: 1, member_id: 1 }]);
		client.close();
		// Same chain-loop cost as the 0013 test above.
	}, 30_000);
});
