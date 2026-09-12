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
			'sessions',
			'tasks',
			'volunteers'
		]);
		client.close();
	});
});
