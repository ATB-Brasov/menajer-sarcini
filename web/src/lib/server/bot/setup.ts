import type { Bot } from 'grammy';
import { env } from '$env/dynamic/private';

const COMMANDS = [
	{ command: 'ajutor', description: 'Cum se folosește botul' },
	{ command: 'app', description: 'Deschide aplicația de sarcini' },
	{ command: 'sarcini', description: 'Arată lista de sarcini' },
	{ command: 'sarcina', description: 'Detalii despre o sarcină' },
	{ command: 'accept_sarcina', description: 'Ia o sarcină în lucru' },
	{ command: 'sarcina_gata', description: 'Marchează sarcina ca terminată' },
	{ command: 'renunt', description: 'Renunță la o sarcină' },
	{ command: 'voluntari', description: 'Lista voluntarilor și punctele lor' },
	{
		command: 'sarcina_noua',
		description: 'Adaugă o sarcină (admin; răspunde la un mesaj pt. descriere)'
	},
	{ command: 'promoveaza', description: 'Fă voluntarul administrator (admin)' },
	{ command: 'degradeaza', description: 'Retrogradează un administrator (admin)' },
	{ command: 'setgrup', description: 'Înregistrează grupul curent (admin)' },
	{ command: 'grupe', description: 'Listează grupurile înregistrate' },
	{ command: 'sync', description: 'Creează conturi pentru membrii grupului (admin)' }
];

/**
 * Configures the Mini App menu button + bot command list.
 * Only touches Telegram when WEBAPP_URL is configured.
 *
 * Commands are registered for explicit private/group scopes (plus the
 * default fallback) — this is what makes the «/» commands button show up
 * in the message input. Clients cache the list, so a chat may need to be
 * closed and reopened after (re)registration.
 */
export async function setupBotUi(bot: Bot): Promise<void> {
	const webappUrl = env.WEBAPP_URL;

	await bot.api.setMyCommands(COMMANDS, { scope: { type: 'all_private_chats' } });
	await bot.api.setMyCommands(COMMANDS, { scope: { type: 'all_group_chats' } });
	await bot.api.setMyCommands(COMMANDS, { scope: { type: 'default' } });

	if (webappUrl) {
		await bot.api.setChatMenuButton({
			menu_button: { type: 'web_app', text: 'Sarcini', web_app: { url: webappUrl } }
		});
	}
}
