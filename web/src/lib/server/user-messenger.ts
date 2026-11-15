/**
 * Fire-and-forget sink for direct Telegram DMs sent from the web side
 * (e.g. password-reset codes). Wired once at boot with the bot instance
 * (see hooks.server.ts); a no-op in tests or when no bot is configured.
 */
type UserMessenger = (telegramId: number, text: string) => Promise<unknown>;

let messenger: UserMessenger | null = null;

export function setUserMessenger(fn: UserMessenger | null): void {
	messenger = fn;
}

/** True when an instant DM path is wired; callers can fall back to the outbox. */
export function hasUserMessenger(): boolean {
	return messenger !== null;
}

/** DMs a volunteer without blocking or throwing into the caller. */
export function notifyUser(telegramId: number, text: string): void {
	if (messenger === null) {
		console.warn(`[user-messenger] no messenger wired — would DM ${telegramId}: ${text}`);
		return;
	}
	Promise.resolve(messenger(telegramId, text)).catch((err) => {
		console.error(`[user-messenger] failed to DM ${telegramId}:`, err);
	});
}
