import { Bot, InlineKeyboard, type Context } from 'grammy';
import type { TaskWithNotes, Volunteer, VolunteerRole } from '$lib/types';
import { ROLE_LABELS, volunteerName } from '$lib/types';
import type { TaskService } from '$lib/server/core/services';
import { ServiceError } from '$lib/server/core/services';

function esc(text: string): string {
	return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function formatTask(task: TaskWithNotes): string {
	const description = task.description ? `\n${esc(task.description)}\n` : '';
	const notesText = task.notes.length
		? `\nComentarii:\n\n${task.notes.map((n) => `  • ${esc(n.text)}`).join('\n')}`
		: '';
	return `Sarcina #${task.id}:

${esc(task.title)}
${description}
statut: ${task.status}
responsabil: ${task.assigneeId ?? '—'}

puncte: ${task.points}
termen: ${task.deadline ?? '—'}

data început: ${task.startedAt ?? '—'}
data sfîrșit: ${task.finishedAt ?? '—'}${notesText}`;
}

async function replyTask(ctx: Context, service: TaskService, id: number): Promise<void> {
	const task = await service.getTask(id);
	if (!task) {
		await ctx.reply(`eroare: nu am găsit sarcina cu id-ul ${id}`);
		return;
	}
	await ctx.reply(formatTask(task), { parse_mode: 'HTML' });
}

function parseId(args?: string): number | null {
	if (!args) return null;
	const id = Number(args.trim());
	return Number.isInteger(id) && id > 0 ? id : null;
}

/** Short task title from a message: first line, ~50 chars, word boundary. */
function deriveTitle(text: string): string {
	const clean = text.replace(/\s+/g, ' ').trim();
	if (clean.length <= 50) return clean;
	const cut = clean.slice(0, 50);
	const space = cut.lastIndexOf(' ');
	return `${space > 20 ? cut.slice(0, space) : cut}…`;
}

function formatVolunteer(v: Volunteer): string {
	const handle = v.username ? ` (@${v.username})` : '';
	return `${volunteerName(v)}${handle} — ${v.telegramId} · ${ROLE_LABELS[v.role]} · ${v.points} puncte`;
}

const USAGE_ID = `utilizare: /sarcina «id_sarcină»

eroare: parametrul «id_sarcină» lipsește`;

export function createBot(
	token: string,
	service: TaskService,
	webappUrl?: string,
	miniappShortName?: string
): Bot {
	const bot = new Bot(token);

	// Keep volunteer profiles fresh on every interaction.
	bot.use(async (ctx, next) => {
		if (ctx.from && !ctx.from.is_bot) {
			await service.upsertVolunteer({
				telegramId: ctx.from.id,
				firstName: ctx.from.first_name,
				lastName: ctx.from.last_name,
				username: ctx.from.username
			});
		}
		await next();
	});

	bot.command('start', (ctx) =>
		ctx.reply(
			'Salut! Sunt ATBot, botul de sarcini.\n\nComenzi: /sarcina_noua, /sarcini, /sarcina, /accept_sarcina, /sarcina_gata\n\nScrie /ajutor pentru instrucțiuni.'
		)
	);

	bot.command('ajutor', (ctx) => {
		const appLine = webappUrl ? '📱 /app — deschide aplicația de sarcini (Mini App)\n\n' : '';
		ctx.reply(
			'🤖 ATBot — gestionarea sarcinilor\n\n' +
				'Cum începi:\n' +
				'1. Vezi lista de sarcini: /sarcini\n' +
				'2. Ia o sarcină în lucru: /accept_sarcina «id»\n' +
				'3. Când ai terminat: /sarcina_gata «id»\n' +
				'   Primești puncte pentru fiecare sarcină terminată!\n\n' +
				'Detalii despre o sarcină: /sarcina «id»\n' +
				'Scurtătură: scrie /sarcina_5 pentru sarcina #5\n' +
				'Lista voluntarilor: /voluntari\n\n' +
				appLine +
				'Descrierea fiecărei comenzi o găsești în meniul de comenzi al botului.\n' +
				'Doar pentru administratori: /sarcina_noua «titlu» (sau răspunde la un ' +
				'mesaj cu /sarcina_noua ca să devină descrierea sarcinii), /promoveaza «id», /degradeaza «id»'
		);
	});

	bot.command('app', (ctx) => {
		if (!webappUrl) {
			ctx.reply('Mini App-ul nu este configurat (lipsește WEBAPP_URL pe server).');
			return;
		}
		if (ctx.chat?.type === 'private') {
			// web_app buttons are only allowed in private chats
			ctx.reply('Deschide lista de sarcini:', {
				reply_markup: {
					inline_keyboard: [[{ text: '📱 Sarcini', web_app: { url: webappUrl } }]]
				}
			});
			return;
		}

		// In groups, inline web_app buttons are rejected by Telegram.
		// A direct link (t.me/<bot>/<short_name>) opens the Mini App with
		// full auth context; the raw URL only opens it in a browser.
		const username = bot.botInfo?.username;
		const directLink =
			username && miniappShortName ? `https://t.me/${username}/${miniappShortName}` : null;

		if (directLink) {
			ctx.reply('Deschide lista de sarcini:', {
				reply_markup: {
					inline_keyboard: [[{ text: '📱 Sarcini', url: directLink }]]
				}
			});
		} else {
			ctx.reply(
				`Deschide lista de sarcini: <a href="${webappUrl}">📱 Sarcini</a>\n\n` +
					'(dar fără autentificare — pentru Mini App complet, scrie-mi în privat, ' +
					'sau configurează MINIAPP_SHORT_NAME pe server)',
				{ parse_mode: 'HTML', link_preview_options: { is_disabled: true } }
			);
		}
	});

	/** Inline button that opens the task in the Mini App for editing. */
	const editButton = (taskId: number, isPrivate: boolean): InlineKeyboard | null => {
		if (!webappUrl) return null;
		const kb = new InlineKeyboard();
		if (bot.botInfo?.username && miniappShortName) {
			// works in any chat: direct link carries auth + start param
			kb.url(
				'✏️ Editează sarcina',
				`https://t.me/${bot.botInfo.username}/${miniappShortName}?startapp=task-${taskId}`
			);
		} else if (isPrivate) {
			// web_app buttons only work in private chats
			kb.webApp('✏️ Editează sarcina', `${webappUrl}/tasks/${taskId}`);
		} else {
			return null;
		}
		return kb;
	};

	bot.command('sarcina_noua', async (ctx) => {
		if (!ctx.from) return;

		// Replying to a message uses it as the task description and
		// derives a short title from its first ~50 characters.
		const replied = ctx.msg?.reply_to_message;
		const repliedText = replied?.text ?? replied?.caption;
		let title = ctx.match?.trim();
		let description: string | null = null;
		if (repliedText) {
			description = repliedText.trim();
			if (!title) title = deriveTitle(repliedText);
		}
		if (!title) {
			await ctx.reply(
				'utilizare: /sarcina_noua «titlu»\n' +
					'sau răspunde la un mesaj cu /sarcina_noua\n\n' +
					'eroare: lipsește parametrul «titlu»'
			);
			return;
		}

		try {
			const task = await service.createTask(title, 1, ctx.from.id, description);
			const keyboard = editButton(task.id, ctx.chat?.type === 'private');
			await ctx.reply(
				`Am adăugat sarcină cu titlul: «${esc(task.title)}» (#${task.id})` +
					(description ? '\n\nDescrierea e mesajul la care ai răspuns.' : ''),
				{
					parse_mode: 'HTML',
					...(keyboard ? { reply_markup: keyboard } : {})
				}
			);
		} catch (e) {
			if (e instanceof ServiceError) {
				await ctx.reply(`eroare: ${e.message}`);
				return;
			}
			throw e;
		}
	});

	bot.command('sarcini', async (ctx) => {
		const tasks = await service.listTasks();
		if (tasks.length === 0) {
			await ctx.reply('Nu există sarcini. Adaugă una cu /sarcina_noua «titlu»');
			return;
		}
		const lines = tasks.map((t) => `/sarcina_${t.id}: ${esc(t.title)}`).join('\n');
		await ctx.reply(`Lista de sarcini:\n\n${lines}`, { parse_mode: 'HTML' });
	});

	bot.command('sarcina', async (ctx) => {
		const id = parseId(ctx.match);
		if (id === null) {
			await ctx.reply(
				ctx.match ? USAGE_ID : USAGE_ID.replace('lipsește', 'trebuie să fie de tip numeric')
			);
			return;
		}
		await replyTask(ctx, service, id);
	});

	bot.command('accept_sarcina', async (ctx) => {
		if (!ctx.from) return;
		const id = parseId(ctx.match);
		if (id === null) {
			await ctx.reply(USAGE_ID);
			return;
		}
		try {
			const task = await service.acceptTask(id, ctx.from.id);
			await ctx.reply(formatTask({ ...task, notes: [] }), { parse_mode: 'HTML' });
		} catch (e) {
			if (e instanceof ServiceError) {
				await ctx.reply(`eroare: ${e.message}`);
				return;
			}
			throw e;
		}
	});

	bot.command('sarcina_gata', async (ctx) => {
		if (!ctx.from) return;
		const id = parseId(ctx.match);
		if (id === null) {
			await ctx.reply(USAGE_ID);
			return;
		}
		try {
			const task = await service.finishTask(id, ctx.from.id);
			const points = await service.getPoints(ctx.from.id);
			await ctx.reply(`Bravo! Sarcina #${task.id} e terminată.\nAi acum ${points} puncte.`);
		} catch (e) {
			if (e instanceof ServiceError) {
				await ctx.reply(`eroare: ${e.message}`);
				return;
			}
			throw e;
		}
	});

	bot.command(['sarcina_modifica', 'mod'], (ctx) =>
		ctx.reply(`Comanda /mod este în dezvoltare. Parametri: «${ctx.match ?? ''}»`)
	);

	bot.command('voluntari', async (ctx) => {
		const volunteers = await service.listVolunteers();
		if (volunteers.length === 0) {
			await ctx.reply('Nu există voluntari încă.');
			return;
		}
		const lines = volunteers.map((v) => `• ${esc(formatVolunteer(v))}`).join('\n');
		await ctx.reply(`Voluntari:\n\n${lines}`, { parse_mode: 'HTML' });
	});

	const roleCommand = (command: 'promoveaza' | 'degradeaza', role: VolunteerRole) =>
		bot.command(command, async (ctx) => {
			if (!ctx.from) return;
			const id = parseId(ctx.match);
			if (id === null) {
				await ctx.reply(
					`utilizare: /${command} «id_voluntar»\n\neroare: lipsește parametrul «id_voluntar»`
				);
				return;
			}
			try {
				const volunteer = await service.setRole(id, role, ctx.from.id);
				await ctx.reply(`Am actualizat rolul: ${esc(formatVolunteer(volunteer))}`, {
					parse_mode: 'HTML'
				});
			} catch (e) {
				if (e instanceof ServiceError) {
					await ctx.reply(`eroare: ${e.message}`);
					return;
				}
				throw e;
			}
		});

	roleCommand('promoveaza', 'admin');
	roleCommand('degradeaza', 'volunteer');

	// /sarcina_<id> shortcut messages
	bot.hears(/^\/sarcina_(\d+)(@\S+)?$/, async (ctx) => {
		await replyTask(ctx, service, Number(ctx.match[1]));
	});

	return bot;
}
