import type { Handle } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import { createDb } from '$lib/server/db';
import { runMigrations } from '$lib/server/db/migrate';
import { TaskService } from '$lib/server/core/services';
import { SESSION_COOKIE } from '$lib/server/session';
import { createBot } from '$lib/server/bot/bot';
import { createScheduledJobs } from '$lib/server/bot/jobs';
import { setupBotUi } from '$lib/server/bot/setup';
import { setGroupMessenger } from '$lib/server/group-notifier';
import { setUserMessenger } from '$lib/server/user-messenger';

// Survive dev-HMR module re-evaluation: these live on globalThis so a fresh
// module copy (vite full reload) reuses the already-running bot instead of
// starting a second long-poller (grammY dies with "terminated by other
// getUpdates request"). A failed boot clears the promise for retry.
const boot = globalThis as typeof globalThis & {
	__atbotStarted?: boolean;
	__atbotInit?: Promise<void> | null;
};

/**
 * Runs once at server startup (before listening), with dynamic env set.
 * Applies DB migrations, then starts the Telegram bot (long polling).
 *
 * Memoized on purpose: SvelteKit invokes it before the first request (which
 * in dev is the first HTTP request only), while the vite dev server triggers
 * it eagerly at startup — both calls must share one run. A failed boot is
 * forgotten so the next caller can retry.
 */
export function init(): Promise<void> {
	if (!boot.__atbotInit) {
		boot.__atbotInit = initApp().catch((err) => {
			boot.__atbotInit = null;
			throw err;
		});
	}
	return boot.__atbotInit;
}

async function initApp(): Promise<void> {
	await runMigrations(env.DATABASE_URL ?? 'file:data/atbot.db', env.TURSO_AUTH_TOKEN);

	const service = new TaskService(createDb());

	// Bootstrap the owner account from OWNER_TELEGRAM_ID (idempotent).
	const ownerId = env.OWNER_TELEGRAM_ID;
	if (ownerId && /^\d+$/.test(ownerId)) {
		await service.bootstrapOwner(Number(ownerId));
	} else if (ownerId) {
		console.warn('[init] OWNER_TELEGRAM_ID is not a numeric Telegram id; ignoring');
	}

	// Skip placeholder tokens (e.g. straight from .env.example)
	const token = env.BOT_TOKEN;
	const looksReal = token && /^\d+:[\w-]{30,}$/.test(token);

	if (looksReal && !boot.__atbotStarted) {
		boot.__atbotStarted = true; // guard against dev-HMR double start
		const bot = createBot(token, service, env.WEBAPP_URL, env.MINIAPP_SHORT_NAME);
		await setupBotUi(bot);
		setGroupMessenger((chatId, text) => bot.api.sendMessage(chatId, text));
		// Instant DMs from the web side (password-reset codes).
		setUserMessenger((telegramId, text) => bot.api.sendMessage(telegramId, text));
		// Without MINIAPP_SHORT_NAME the t.me/<bot>/<app> direct links can't be
		// built, so Mini App buttons fall back to plain links / private-only.
		if (env.WEBAPP_URL && !env.MINIAPP_SHORT_NAME) {
			console.warn(
				'[init] WEBAPP_URL is set but MINIAPP_SHORT_NAME is missing — ' +
					'Mini App buttons in groups need it (BotFather short name must match)'
			);
		}
		// Long polling — webhook mode is a documented future option.
		void bot.start({
			onStart: (me) => console.log(`[bot] polling as @${me.username}`)
		});
		bot.catch((err) => console.error('[bot] error:', err.error));

		// Scheduled maintenance: event start flips, 24h reminders, notification
		// DMs. One pass at boot, then every minute; unref'd so it never holds
		// the process open on shutdown.
		const jobs = createScheduledJobs(bot, service);
		const runJobs = () => jobs.run().catch((err) => console.error('[jobs] error:', err));
		void runJobs();
		setInterval(runJobs, 60_000).unref();
	}
}

export const handle: Handle = async ({ event, resolve }) => {
	const token = event.cookies.get(SESSION_COOKIE);
	event.locals.volunteer = token ? await new TaskService(createDb()).resolveSession(token) : null;
	return resolve(event);
};
