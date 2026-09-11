import type { Handle } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import { createDb } from '$lib/server/db';
import { runMigrations } from '$lib/server/db/migrate';
import { TaskService } from '$lib/server/core/services';
import { createBot } from '$lib/server/bot/bot';
import { setupBotUi } from '$lib/server/bot/setup';

let started = false;

/**
 * Runs once at server startup (before listening), with dynamic env set.
 * Applies DB migrations, then starts the Telegram bot (long polling).
 */
export async function init(): Promise<void> {
	await runMigrations(env.DATABASE_URL ?? 'file:data/atbot.db', env.TURSO_AUTH_TOKEN);

	// Skip placeholder tokens (e.g. straight from .env.example)
	const token = env.BOT_TOKEN;
	const looksReal = token && /^\d+:[\w-]{30,}$/.test(token);

	if (looksReal && !started) {
		started = true; // guard against dev-HMR double start
		const bot = createBot(
			token,
			new TaskService(createDb()),
			env.WEBAPP_URL,
			env.MINIAPP_SHORT_NAME
		);
		await setupBotUi(bot);
		// Long polling — webhook mode is a documented future option.
		void bot.start({
			onStart: (me) => console.log(`[bot] polling as @${me.username}`)
		});
		bot.catch((err) => console.error('[bot] error:', err.error));
	}
}

export const handle: Handle = async ({ event, resolve }) => resolve(event);
