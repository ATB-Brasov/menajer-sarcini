import { defineConfig } from 'drizzle-kit';

export default defineConfig({
	dialect: 'turso',
	schema: './src/lib/server/db/schema.ts',
	dbCredentials: {
		url: process.env.DATABASE_URL ?? 'file:data/atbot.db',
		authToken: process.env.TURSO_AUTH_TOKEN
	},
	out: './drizzle'
});
