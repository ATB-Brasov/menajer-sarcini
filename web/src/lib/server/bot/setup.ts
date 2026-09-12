import type { Bot } from 'grammy';
import { env } from '$env/dynamic/private';

/**
 * Configures the Mini App menu button + bot command list.
 * Only touches Telegram when WEBAPP_URL is configured.
 */
export async function setupBotUi(bot: Bot): Promise<void> {
	const webappUrl = env.WEBAPP_URL;

	await bot.api.setMyCommands([
		{ command: 'ajutor', description: 'Cum se folosește botul' },
		{ command: 'app', description: 'Deschide aplicația de sarcini' },
		{ command: 'sarcini', description: 'Arată lista de sarcini' },
		{ command: 'sarcina', description: 'Detalii despre o sarcină' },
		{ command: 'accept_sarcina', description: 'Ia o sarcină în lucru' },
		{ command: 'sarcina_gata', description: 'Marchează sarcina ca terminată' },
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
	]);

	if (webappUrl) {
		await bot.api.setChatMenuButton({
			menu_button: { type: 'web_app', text: 'Sarcini', web_app: { url: webappUrl } }
		});
	}
}
