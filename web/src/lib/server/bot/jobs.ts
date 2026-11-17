import type { Bot } from 'grammy';
import type { TaskService } from '$lib/server/core/services';

/**
 * Periodic maintenance run alongside the bot's long polling:
 * 1. flips event-kind tasks to `working` once their scheduled start passes;
 * 2. permanently deletes trashed tasks past their retention window;
 * 3. posts 24h reminders in the task's group (deadline for deliverables,
 *    startDate for events), guarded by `reminded_at`;
 * 4. drains the notification outbox into volunteer DMs.
 */
export function createScheduledJobs(bot: Bot, service: TaskService) {
	async function run(): Promise<void> {
		const flipped = await service.startDueEvents();
		if (flipped > 0) console.log(`[jobs] started ${flipped} due event(s)`);

		const purged = await service.purgeExpiredDeletedTasks();
		if (purged > 0) console.log(`[jobs] permanently deleted ${purged} trashed task(s)`);

		const due = await service.dueReminders();
		for (const task of due) {
			const copy =
				task.kind === 'event'
					? `📅 Evenimentul #${task.id} «${task.title}» are loc în mai puțin de 24 de ore.`
					: `⏳ Sarcina #${task.id} «${task.title}» are termenul în mai puțin de 24 de ore.`;
			if (task.groupChatId !== null) {
				try {
					await bot.api.sendMessage(task.groupChatId, copy);
				} catch {
					// Bot may have been removed from the chat; still mark reminded
					// so we don't retry forever.
				}
			}
			// §5.3/D11: every accepter gets a DM regardless of overrides —
			// queued here, drained by the outbox loop below in the same run.
			await service.remindAccepters(task.id, copy);
			await service.markReminded(task.id);
		}

		const pending = await service.pendingNotifications();
		for (const n of pending) {
			try {
				await bot.api.sendMessage(n.telegramId, n.text);
				await service.markNotificationsSent([n.id]);
			} catch {
				// Leave queued; retried on the next run.
			}
		}
	}
	return { run };
}
