import { createClient, type Client } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { env } from '$env/dynamic/private';
import * as schema from './schema';

let client: Client | null = null;

export function getDbUrl(): string {
	return env.DATABASE_URL ?? 'file:data/atbot.db';
}

export function createDb(): ReturnType<typeof drizzle<typeof schema>> {
	if (client) return drizzle(client, { schema });

	const url = getDbUrl();
	const authToken = env.TURSO_AUTH_TOKEN;

	client = authToken ? createClient({ url, authToken }) : createClient({ url });
	client.executeMultiple('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

	return drizzle(client, { schema });
}

export type Db = ReturnType<typeof createDb>;
export { schema };
