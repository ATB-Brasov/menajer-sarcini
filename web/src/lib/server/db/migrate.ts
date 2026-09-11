import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/libsql/migrator';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import * as schema from './schema';

/**
 * Locates the drizzle migrations folder (the one containing meta/_journal.json):
 * 1. MIGRATIONS_DIR env override
 * 2. ./drizzle relative to the working directory (dev: web/, Docker: /app)
 * 3. relative to this module (dev source tree and built output are both 4 levels deep)
 */
function findMigrationsFolder(): string {
	const candidates = [
		process.env.MIGRATIONS_DIR,
		'drizzle',
		join(fileURLToPath(new URL('.', import.meta.url)), '../../../../drizzle')
	].filter((c): c is string => !!c);

	for (const candidate of candidates) {
		const dir = resolve(candidate);
		if (existsSync(join(dir, 'meta', '_journal.json'))) return dir;
	}

	throw new Error(
		`Migrations folder not found (looked in: ${candidates.join(', ')}). Set MIGRATIONS_DIR to override.`
	);
}

/**
 * Applies drizzle migrations (web/drizzle/*.sql, tracked in
 * __drizzle_migrations). Remote DBs (Turso) are migrated with
 * `pnpm drizzle-kit push` instead.
 */
export async function runMigrations(dbUrl: string, authToken?: string): Promise<void> {
	if (!dbUrl.startsWith('file:')) return;

	const path = resolve(dbUrl.slice('file:'.length));
	mkdirSync(dirname(path), { recursive: true });

	const client = createClient(authToken ? { url: dbUrl, authToken } : { url: dbUrl });
	try {
		client.executeMultiple('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
		const db = drizzle(client, { schema });
		await migrate(db, { migrationsFolder: findMigrationsFolder() });
	} finally {
		client.close();
	}
}
