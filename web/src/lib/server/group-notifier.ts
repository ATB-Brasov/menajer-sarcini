/**
 * Fire-and-forget sink for posting messages into registered group chats.
 * Wired once at boot with the bot instance (see hooks.server.ts); a no-op
 * in tests or when no bot is configured.
 */
type GroupMessenger = (chatId: number, text: string) => Promise<unknown>;

let messenger: GroupMessenger | null = null;

export function setGroupMessenger(fn: GroupMessenger | null): void {
	messenger = fn;
}

/** Posts into a group chat without blocking or throwing into the caller. */
export function notifyGroup(chatId: number | null, text: string): void {
	if (chatId === null) return;
	if (messenger === null) {
		console.warn(`[group-notifier] no messenger wired — would post to chat ${chatId}: ${text}`);
		return;
	}
	Promise.resolve(messenger(chatId, text)).catch((err) => {
		console.error(`[group-notifier] failed to post to chat ${chatId}:`, err);
	});
}
