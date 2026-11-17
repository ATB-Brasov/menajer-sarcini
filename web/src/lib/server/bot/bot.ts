import { Bot, InlineKeyboard, type Context } from 'grammy';
import type { TaskDetail, Volunteer } from '$lib/types';
import { ROLE_LABELS, IMPORTANCE_LABELS, isAdmin, volunteerName } from '$lib/types';
import type { TaskService } from '$lib/server/core/services';
import { ServiceError } from '$lib/server/core/services';
import type { ActorContext } from '$lib/server/core/permissions';

function esc(text: string): string {
	return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function formatTask(task: TaskDetail): string {
	const description = task.description ? `\n${esc(task.description)}\n` : '';
	const notesText = task.notes.length
		? `\nComentarii:\n\n${task.notes.map((n) => `  • ${esc(n.text)}`).join('\n')}`
		: '';
	const assignees = task.assigneeNames.length > 0 ? task.assigneeNames.join(', ') : '—';
	// Participants for events, responsibles for deliverable tasks.
	const peopleLabel = task.kind === 'event' ? 'participanți' : 'responsabili';
	const importance =
		task.importance !== 'normal' ? `\nimportanță: ${IMPORTANCE_LABELS[task.importance]}` : '';
	const eventStart =
		task.startDate && task.kind === 'event' ? `\nce se ține: ${task.startDate}` : '';
	const blockers = task.blockedBy.length
		? `\nblocată de: ${task.blockedBy.map((b) => `#${b.id}`).join(', ')}`
		: '';
	const subtasks = task.subtaskTotal
		? `\nsub-sarcini: ${task.subtaskTotal - task.subtaskOpen}/${task.subtaskTotal} gata`
		: '';
	return `Sarcina #${task.id}:

${esc(task.title)}
${description}
statut: ${task.status}
${peopleLabel}: ${assignees}${importance}${eventStart}${blockers}${subtasks}

puncte: ${task.points}
termen: ${task.deadline ?? '—'}

data început: ${task.startedAt ?? '—'}
data sfîrșit: ${task.finishedAt ?? '—'}${notesText}`;
}

async function replyTask(
	ctx: Context,
	service: TaskService,
	id: number,
	viewer?: ActorContext
): Promise<void> {
	const task = await service.getTask(id, viewer);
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

/** Parses exactly two positive integers: «first» «second». */
function parseTwo(args?: string): [number, number] | null {
	const parts = (args ?? '').trim().split(/\s+/);
	if (parts.length !== 2) return null;
	const [a, b] = parts.map(Number);
	return Number.isInteger(a) && a > 0 && Number.isInteger(b) && b > 0 ? [a, b] : null;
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
	return `${volunteerName(v)}${handle} — #${v.id} · ${ROLE_LABELS[v.role]}${
		v.active ? '' : ' (dezactivat)'
	} · ${v.points} puncte`;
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

	/** Resolves the acting volunteer by Telegram id; null for strangers. */
	const actor = async (ctx: Context): Promise<Volunteer | null> => {
		if (!ctx.from || ctx.from.is_bot) return null;
		return service.getVolunteerByTelegramId(ctx.from.id);
	};

	/** Replies a friendly denial when the sender isn't a known volunteer. */
	const knownVolunteer = async (ctx: Context): Promise<Volunteer | null> => {
		const v = await actor(ctx);
		if (!v)
			await ctx.reply(
				'Nu te găsesc în baza de date a voluntarilor. Un administrator trebuie să-ți ' +
					'creeze contul sau să ruleze /sync în grupul vostru.'
			);
		return v;
	};

	/** Admin/owner gate shared by management commands. */
	const requireAdmin = async (ctx: Context): Promise<Volunteer | null> => {
		const v = await knownVolunteer(ctx);
		if (v && !isAdmin(v.role)) await ctx.reply('Această comandă e doar pentru administratori.');
		return v && isAdmin(v.role) ? v : null;
	};

	/** Viewer context for visibility-filtered fetches (Robotyaga §5). */
	const viewer = async (v: Volunteer): Promise<ActorContext | undefined> =>
		(await service.loadActorContext(v.id)) ?? undefined;

	// Group roster tracking: members of registered groups are remembered so
	// /sync can create accounts for them.
	bot.use(async (ctx, next) => {
		await next();
		if (
			ctx.chat &&
			(ctx.chat.type === 'group' || ctx.chat.type === 'supergroup') &&
			ctx.from &&
			!ctx.from.is_bot
		) {
			if (await service.getGroupByChatId(ctx.chat.id)) {
				await service.upsertChatMember({
					chatId: ctx.chat.id,
					userId: ctx.from.id,
					firstName: ctx.from.first_name,
					lastName: ctx.from.last_name,
					username: ctx.from.username
				});
			}
		}
	});

	bot.command('start', (ctx) =>
		ctx.reply(
			'Salut! Sunt ATBot, botul de sarcini.\n\nComenzi: /sarcina_noua, /sarcini, /sarcina, /accept_sarcina, /sarcina_gata, /anuleaza, /renunt\n\nScrie /ajutor pentru instrucțiuni.'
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
				'Anulează o sarcină: /anuleaza «id» (se confirmă înainte)\n' +
				'Renunți la o sarcină: /renunt «id»\n' +
				'Lista voluntarilor: /voluntari\n' +
				'Departamente: /departamente · Sugestii: /sugestii\n\n' +
				appLine +
				'Descrierea fiecărei comenzi o găsești în meniul de comenzi al botului.\n' +
				'Doar pentru administratori: /sarcina_noua «titlu» (sau răspunde la un ' +
				'mesaj cu /sarcina_noua ca să devină descrierea sarcinii), /reactiveaza «id» (readuce ' +
				'o sarcină anulată), /promoveaza «id», /degradeaza «id»; departamente: ' +
				'/departament_nou «nume»; sugestii: /sugereaza_dept «sarcină» «departament» sau ' +
				'/sugereaza_proiect «sarcină» «proiect»; partajări: /partajeaza «sarcină» «departament» ' +
				'și /retrage_partajarea «sarcină» «departament»; /setgrup [proiect] (în grup), /sync (în grup)'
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

	/** Inline button that opens the task's edit form in the Mini App. */
	const editButton = (taskId: number, isPrivate: boolean): InlineKeyboard | null => {
		if (!webappUrl) return null;
		const kb = new InlineKeyboard();
		if (bot.botInfo?.username && miniappShortName) {
			// works in any chat: direct link carries auth + start param
			// ('edit-' makes the app open the edit form straight away)
			kb.url(
				'✏️ Editează sarcina',
				`https://t.me/${bot.botInfo.username}/${miniappShortName}?startapp=edit-${taskId}`
			);
		} else if (isPrivate) {
			// web_app buttons only work in private chats
			kb.webApp('✏️ Editează sarcina', `${webappUrl}/tasks/${taskId}/edit`);
		} else {
			return null;
		}
		return kb;
	};

	/**
	 * Parses /sarcina_noua flags: importance levels (!recomandat, !necesar,
	 * !prioritar, !urgent — legacy !low maps to !recomandat), !eveniment for
	 * the event kind. Returns the cleaned title plus the parsed options.
	 */
	function parseCreateArgs(raw: string): {
		title: string;
		importance: 'recommended' | 'normal' | 'priority' | 'urgent';
		kind: 'task' | 'event';
	} {
		type Importance = 'recommended' | 'normal' | 'priority' | 'urgent';
		const FLAGS: [string, Importance][] = [
			['!recomandat ', 'recommended'],
			['!necesar ', 'normal'],
			['!prioritar ', 'priority'],
			['!urgent ', 'urgent'],
			['!low ', 'recommended'] // legacy spelling
		];
		let title = raw.trim();
		let importance: Importance = 'normal';
		let kind: 'task' | 'event' = 'task';
		for (const [flag, value] of FLAGS) {
			if (title.startsWith(flag)) {
				importance = value;
				title = title.slice(flag.length);
				break;
			}
		}
		if (title.startsWith('!eveniment ')) {
			kind = 'event';
			title = title.slice('!eveniment '.length);
		}
		return { title: title.trim(), importance, kind };
	}

	bot.command(['sfac', 'sarcina_noua'], async (ctx) => {
		const admin = await requireAdmin(ctx);
		if (!admin) return;

		// Replying to a message uses it as the task description and
		// derives a short title from its first ~50 characters.
		const replied = ctx.msg?.reply_to_message;
		const repliedText = replied?.text ?? replied?.caption;
		let raw = ctx.match?.trim() ?? '';
		let description: string | null = null;
		if (repliedText) {
			description = repliedText.trim();
			if (!raw) raw = deriveTitle(repliedText);
		}
		const { title, importance, kind } = parseCreateArgs(raw);
		if (!title) {
			await ctx.reply(
				'utilizare: /sarcina_noua [!recomandat|!necesar|!prioritar|!urgent] [!eveniment] «titlu»\n' +
					'sau răspunde la un mesaj cu /sarcina_noua\n\n' +
					'eroare: lipsește parametrul «titlu»'
			);
			return;
		}

		try {
			// Remember which group the task came from (dashboard group indicator).
			const chatType = ctx.chat?.type;
			const groupChatId =
				chatType === 'group' || chatType === 'supergroup' ? (ctx.chat?.id ?? null) : null;
			// Keep a link back to the surrounding discussion: the replied-to
			// message when present (it becomes the description), else the
			// creation command itself.
			const sourceMessageId = ctx.msg?.reply_to_message?.message_id ?? ctx.msg?.message_id ?? null;
			const task = await service.createTask(
				{ title, description, groupChatId, sourceMessageId, importance, kind },
				admin.id
			);
			const keyboard = editButton(task.id, ctx.chat?.type === 'private');
			await ctx.reply(
				`Am adăugat sarcină cu titlul: «${esc(task.title)}» (#${task.id}, ${task.points} pct)` +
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

	bot.command(['ls', 'sarcini'], async (ctx) => {
		const v = await knownVolunteer(ctx);
		if (!v) return;
		const tasks = await service.listTasks(await viewer(v));
		if (tasks.length === 0) {
			await ctx.reply('Nu există sarcini. Adaugă una cu /sarcina_noua «titlu»');
			return;
		}
		const lines = tasks
			.filter((t) => t.status !== 'finished' && t.status !== 'canceled')
			.map((t) => `/sarcina_${t.id}: ${esc(t.title)}`)
			.join('\n');
		await ctx.reply(`Lista de sarcini:\n\n${lines}`, { parse_mode: 'HTML' });
	});

	bot.command('sarcina', async (ctx) => {
		const v = await knownVolunteer(ctx);
		if (!v) return;
		const id = parseId(ctx.match);
		if (id === null) {
			await ctx.reply(
				ctx.match ? USAGE_ID : USAGE_ID.replace('lipsește', 'trebuie să fie de tip numeric')
			);
			return;
		}
		await replyTask(ctx, service, id, await viewer(v));
	});

	bot.command('anuleaza', async (ctx) => {
		const v = await knownVolunteer(ctx);
		if (!v) return;
		const id = parseId(ctx.match);
		if (id === null) {
			await ctx.reply(USAGE_ID);
			return;
		}
		const task = await service.getTask(id, await viewer(v));
		if (!task) {
			await ctx.reply(`eroare: nu am găsit sarcina cu id-ul ${id}`);
			return;
		}
		if (task.status === 'canceled') {
			await ctx.reply('Sarcina e deja anulată. Un administrator o poate reactiva cu /reactiveaza.');
			return;
		}
		if (!(isAdmin(v.role) || task.assigneeIds.includes(v.id))) {
			await ctx.reply('Doar administratorii sau responsabili pot anula sarcina');
			return;
		}
		await ctx.reply(`Sigur anulezi sarcina #${task.id}: «${esc(task.title)}»?`, {
			parse_mode: 'HTML',
			reply_markup: new InlineKeyboard()
				.text('Da, anulează', `cancel:${id}:1`)
				.text('Nu', `cancel:${id}:0`)
		});
	});

	bot.command('reactiveaza', async (ctx) => {
		const admin = await requireAdmin(ctx);
		if (!admin) return;
		const id = parseId(ctx.match);
		if (id === null) {
			await ctx.reply(USAGE_ID);
			return;
		}
		const task = await service.getTask(id, await viewer(admin));
		if (!task) {
			await ctx.reply(`eroare: nu am găsit sarcina cu id-ul ${id}`);
			return;
		}
		if (task.status !== 'canceled') {
			await ctx.reply('Sarcina nu e anulată, deci nu are ce fi reactivată.');
			return;
		}
		await ctx.reply(`Sigur reactivezi sarcina #${task.id}: «${esc(task.title)}»?`, {
			parse_mode: 'HTML',
			reply_markup: new InlineKeyboard()
				.text('Da, reactivează', `uncancel:${id}:1`)
				.text('Nu', `uncancel:${id}:0`)
		});
	});

	bot.command('renunt', async (ctx) => {
		const v = await knownVolunteer(ctx);
		if (!v) return;
		const id = parseId(ctx.match);
		if (id === null) {
			await ctx.reply(USAGE_ID);
			return;
		}
		const task = await service.getTask(id, await viewer(v));
		if (!task) {
			await ctx.reply(`eroare: nu am găsit sarcina cu id-ul ${id}`);
			return;
		}
		if (task.status === 'finished' || task.status === 'canceled') {
			await ctx.reply('Sarcina nu mai este activă.');
			return;
		}
		if (!task.assigneeIds.includes(v.id)) {
			await ctx.reply('Nu ești responsabil pentru această sarcină.');
			return;
		}
		await ctx.reply(`Sigur renunți la sarcina #${task.id}: «${esc(task.title)}»?`, {
			parse_mode: 'HTML',
			reply_markup: new InlineKeyboard()
				.text('Da, renunț', `refuse:${id}:1`)
				.text('Nu', `refuse:${id}:0`)
		});
	});

	/** Confirmation callbacks for cancel/uncancel/refuse: `<action>:<id>:1` confirms. */
	bot.callbackQuery(/^(?:cancel|uncancel|refuse):(\d+):([01])$/, async (ctx) => {
		const v = await actor(ctx);
		if (!v) {
			await ctx.answerCallbackQuery({ text: 'Nu te găsesc în baza de date a voluntarilor.' });
			return;
		}
		const [, idStr, confirmStr] = ctx.match;
		const id = Number(idStr);
		if (confirmStr === '0') {
			await ctx.answerCallbackQuery({ text: 'Bine, rămâne neschimbată.' });
			return;
		}
		try {
			const action = ctx.callbackQuery.data;
			let done: string;
			if (action?.startsWith('cancel:')) {
				await service.setStatus(id, 'canceled', v.id);
				done = `Sarcina #${id} a fost anulată.`;
			} else if (action?.startsWith('refuse:')) {
				await service.refuseTask(id, v.id);
				done = `Ai renunțat la sarcina #${id}. E din nou disponibilă.`;
			} else {
				await service.setStatus(id, 'idle', v.id);
				done = `Sarcina #${id} a fost reactivată.`;
			}
			await ctx.answerCallbackQuery({ text: done });
			const task = await service.getTask(id, await viewer(v));
			if (task) await replyTask(ctx, service, task.id, await viewer(v));
		} catch (e) {
			if (e instanceof ServiceError) {
				await ctx.answerCallbackQuery({ text: e.message });
				return;
			}
			throw e;
		}
	});

	bot.command('accept_sarcina', async (ctx) => {
		const v = await knownVolunteer(ctx);
		if (!v) return;
		const id = parseId(ctx.match);
		if (id === null) {
			await ctx.reply(USAGE_ID);
			return;
		}
		try {
			const task = await service.claimTask(id, v.id);
			await ctx.reply(formatTask({ ...(await service.getTask(task.id, await viewer(v)))! }), {
				parse_mode: 'HTML'
			});
		} catch (e) {
			if (e instanceof ServiceError) {
				if (e.code === 'approval_required') {
					await service.raiseHand(id, v.id);
					await ctx.reply('Te-am înscris pe lista de interesați. Un administrator te va aproba.');
					return;
				}
				await ctx.reply(`eroare: ${e.message}`);
				return;
			}
			throw e;
		}
	});

	bot.command(['gata', 'sarcina_gata'], async (ctx) => {
		const v = await knownVolunteer(ctx);
		if (!v) return;
		const id = parseId(ctx.match);
		if (id === null) {
			await ctx.reply(USAGE_ID);
			return;
		}
		try {
			const task = await service.finishTask(id, v.id);
			const points = await service.getPoints(v.id);
			await ctx.reply(
				`Bravo! Sarcina #${task.id} e terminată (${task.points} pct).\nAi acum ${points} puncte.`
			);
		} catch (e) {
			if (e instanceof ServiceError) {
				if (e.code === 'subtasks_open') {
					await ctx.reply(`eroare: ${e.message}\nVezi sub-sarcinile: /sarcina_${id}`);
					return;
				}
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
		if (!(await knownVolunteer(ctx))) return;
		const volunteers = await service.listVolunteers();
		if (volunteers.length === 0) {
			await ctx.reply('Nu există voluntari încă.');
			return;
		}
		const lines = volunteers.map((v) => `• ${esc(formatVolunteer(v))}`).join('\n');
		await ctx.reply(`Voluntari:\n\n${lines}`, { parse_mode: 'HTML' });
	});

	const roleCommand = (command: 'promoveaza' | 'degradeaza', role: Volunteer['role']) =>
		bot.command(command, async (ctx) => {
			const admin = await requireAdmin(ctx);
			if (!admin) return;
			const id = parseId(ctx.match);
			if (id === null) {
				await ctx.reply(
					`utilizare: /${command} «id_voluntar»\n\neroare: lipsește parametrul «id_voluntar»`
				);
				return;
			}
			try {
				const volunteer = await service.setRole(id, role, admin.id);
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

	roleCommand('promoveaza', 'administrator');
	roleCommand('degradeaza', 'member');

	// --- Robotyaga flows: departments, suggestions, shares (bot parity) ---

	/** Standard ServiceError reply wrapper for the flow commands below. */
	const flowError = async (ctx: Context, e: unknown): Promise<void> => {
		if (e instanceof ServiceError) {
			await ctx.reply(`eroare: ${e.message}`);
			return;
		}
		throw e;
	};

	bot.command('departamente', async (ctx) => {
		if (!(await knownVolunteer(ctx))) return;
		const depts = await service.listDepartments();
		if (depts.length === 0) {
			await ctx.reply(
				'Niciun departament încă — le creează proprietarul cu /departament_nou «nume».'
			);
			return;
		}
		const vols = await service.listVolunteers();
		const nameOf = (id: number) => {
			const v = vols.find((x) => x.id === id);
			return v ? volunteerName(v) : `#${id}`;
		};
		const lines = depts.map(
			(d) =>
				`• «${esc(d.name)}» (#${d.id}) — ${d.memberIds.length} membri` +
				(d.memberIds.length > 0 ? `: ${esc(d.memberIds.map(nameOf).join(', '))}` : '')
		);
		await ctx.reply(`Departamente:\n\n${lines.join('\n')}`, { parse_mode: 'HTML' });
	});

	bot.command('departament_nou', async (ctx) => {
		const admin = await requireAdmin(ctx);
		if (!admin) return;
		if (admin.role !== 'owner') {
			await ctx.reply('Doar proprietarul poate crea departamente.');
			return;
		}
		const name = ctx.match?.trim();
		if (!name) {
			await ctx.reply('utilizare: /departament_nou «nume»');
			return;
		}
		try {
			const d = await service.createDepartment(name, admin.id);
			await ctx.reply(`Departament creat: «${esc(d.name)}» (#${d.id})`, {
				parse_mode: 'HTML'
			});
		} catch (e) {
			await flowError(ctx, e);
		}
	});

	bot.command('sugestii', async (ctx) => {
		const v = await knownVolunteer(ctx);
		if (!v) return;
		const context = await viewer(v);
		if (!context) return;
		const items = await service.listSuggestions(context);
		if (items.length === 0) {
			await ctx.reply('Nicio sugestie în așteptare sau respinsă.');
			return;
		}
		const lines = items.map(({ suggestion: s, task: t }) => {
			const target = esc(s.targetName ?? `#${s.targetId}`);
			const state = s.status === 'pending' ? 'în așteptare' : 'respinsă';
			const owner = s.suggestedBy === v.id ? 'a ta' : 'primită';
			return `#${t.id} ${esc(t.title)}\n   → «${target}» · ${state} · ${owner}`;
		});
		const decidable = items.some(
			(i) => i.suggestion.status === 'pending' && i.suggestion.suggestedBy !== v.id
		);
		const hint = decidable ? '\n\nDecizie: /accepta_sugestia «id» sau /respinge_sugestia «id»' : '';
		await ctx.reply(`Sugestii:\n\n${lines.join('\n\n')}${hint}`, { parse_mode: 'HTML' });
	});

	bot.command('sugereaza_dept', async (ctx) => {
		const admin = await requireAdmin(ctx);
		if (!admin) return;
		const ids = parseTwo(ctx.match);
		if (!ids) {
			await ctx.reply('utilizare: /sugereaza_dept «id_sarcină» «id_departament»');
			return;
		}
		try {
			const s = await service.suggestTask(ids[0], 'department', ids[1], admin.id);
			await ctx.reply(
				`Sugestie trimisă: #${ids[0]} → «${esc(s.targetName ?? `#${ids[1]}`)}» — în așteptarea destinației.`,
				{ parse_mode: 'HTML' }
			);
		} catch (e) {
			await flowError(ctx, e);
		}
	});

	bot.command('sugereaza_proiect', async (ctx) => {
		const admin = await requireAdmin(ctx);
		if (!admin) return;
		const ids = parseTwo(ctx.match);
		if (!ids) {
			await ctx.reply('utilizare: /sugereaza_proiect «id_sarcină» «id_proiect»');
			return;
		}
		try {
			const s = await service.suggestTask(ids[0], 'project', ids[1], admin.id);
			await ctx.reply(
				`Sugestie trimisă: #${ids[0]} → «${esc(s.targetName ?? `#${ids[1]}`)}» — în așteptarea destinației.`,
				{ parse_mode: 'HTML' }
			);
		} catch (e) {
			await flowError(ctx, e);
		}
	});

	bot.command('accepta_sugestia', async (ctx) => {
		const v = await knownVolunteer(ctx);
		if (!v) return;
		const id = parseId(ctx.match);
		if (id === null) {
			await ctx.reply('utilizare: /accepta_sugestia «id_sarcină»');
			return;
		}
		try {
			await service.decideSuggestion(id, true, v.id);
			await ctx.reply(`✅ Am acceptat sarcina #${id} — a fost publicată în destinație.`);
		} catch (e) {
			await flowError(ctx, e);
		}
	});

	bot.command('respinge_sugestia', async (ctx) => {
		const v = await knownVolunteer(ctx);
		if (!v) return;
		const id = parseId(ctx.match);
		if (id === null) {
			await ctx.reply('utilizare: /respinge_sugestia «id_sarcină»');
			return;
		}
		try {
			await service.decideSuggestion(id, false, v.id);
			await ctx.reply(
				`❌ Am respins sarcina #${id} — a devenit «stale»: autorul o poate edita și sugera din nou.`
			);
		} catch (e) {
			await flowError(ctx, e);
		}
	});

	bot.command('partajeaza', async (ctx) => {
		const admin = await requireAdmin(ctx);
		if (!admin) return;
		const ids = parseTwo(ctx.match);
		if (!ids) {
			await ctx.reply('utilizare: /partajeaza «id_sarcină» «id_departament»');
			return;
		}
		try {
			const shares = await service.shareTask(ids[0], ids[1], admin.id);
			const names = shares
				.map((s) => `«${esc(s.departmentName ?? `#${s.departmentId}`)}»`)
				.join(', ');
			await ctx.reply(`#${ids[0]} e partajat cu ${names} — doar citire.`, {
				parse_mode: 'HTML'
			});
		} catch (e) {
			await flowError(ctx, e);
		}
	});

	bot.command('retrage_partajarea', async (ctx) => {
		const admin = await requireAdmin(ctx);
		if (!admin) return;
		const ids = parseTwo(ctx.match);
		if (!ids) {
			await ctx.reply('utilizare: /retrage_partajarea «id_sarcină» «id_departament»');
			return;
		}
		try {
			await service.revokeShare(ids[0], ids[1], admin.id);
			await ctx.reply(`Partajarea sarcinii #${ids[0]} a fost retrasă.`);
		} catch (e) {
			await flowError(ctx, e);
		}
	});

	/** Registers the current chat as a managed group (admin only). */
	bot.command('setgrup', async (ctx) => {
		const admin = await requireAdmin(ctx);
		if (!admin) return;
		if (ctx.chat?.type !== 'group' && ctx.chat?.type !== 'supergroup') {
			await ctx.reply('Folosește /setgrup într-un grup.');
			return;
		}
		const title =
			(ctx.chat.type === 'supergroup' && 'title' in ctx.chat ? ctx.chat.title : null) ?? null;

		// Optional argument: /setgrup «proiect» sets the default project for
		// tasks created here (matched by #id or exact title, case-insensitive).
		const projArg = ctx.match?.trim() ?? '';
		let defaultProjectId: number | undefined;
		let projectName: string | null = null;
		if (projArg) {
			const all = await service.listProjects();
			const wanted = projArg.replace(/^#/, '');
			const project = /^\d+$/.test(wanted)
				? all.find((p) => String(p.id) === wanted)
				: all.find((p) => p.title.toLowerCase() === projArg.toLowerCase());
			if (!project) {
				await ctx.reply(
					`Nu am găsit proiectul «${esc(projArg)}». Folosește /setgrup «#id» sau numele exact al proiectului (lista e în Mini App, tab-ul Proiecte).`
				);
				return;
			}
			if (project.status !== 'active') {
				await ctx.reply(`Proiectul «${esc(project.title)}» e arhivat și nu poate fi implicit.`);
				return;
			}
			defaultProjectId = project.id;
			projectName = project.title;
		}

		const group = await service.registerGroup({
			chatId: ctx.chat.id,
			title,
			defaultProjectId
		});
		const projectLine =
			defaultProjectId !== undefined
				? `\nProiect implicit: «${esc(projectName ?? projArg)}» — sarcinile noi create aici intră automat în el.`
				: '';
		await ctx.reply(
			`Grupul «${esc(group.title ?? `#${ctx.chat.id}`)}» a fost înregistrat (#${group.id}).\n` +
				'Acum pot urmări cine interacționează aici. Rulează /sync ca să creezi conturi pentru membri.' +
				projectLine,
			{ parse_mode: 'HTML' }
		);
	});

	/** Lists managed groups with their defaults and roster size. */
	bot.command('grupe', async (ctx) => {
		if (!(await knownVolunteer(ctx))) return;
		const registered = await service.listGroups();
		if (registered.length === 0) {
			await ctx.reply(
				'Niciun grup înregistrat încă. Un administrator poate rula /setgrup într-un grup.'
			);
			return;
		}
		const projects = new Map((await service.listProjects()).map((p) => [p.id, p.title]));
		const lines = await Promise.all(
			registered.map(async (g) => {
				const members = await service.listChatMembers(g.chatId);
				const department = g.department ? ` · departament: ${esc(g.department)}` : '';
				const tags = g.defaultTags ? ` · taguri: ${esc(g.defaultTags)}` : '';
				const project =
					g.defaultProjectId !== null
						? ` · proiect implicit: «${esc(projects.get(g.defaultProjectId) ?? `#${g.defaultProjectId}`)}»`
						: '';
				return `• «${esc(g.title ?? `#${g.chatId}`)}» (#${g.id}) — ${members.length} membri urmăriți${department}${tags}${project}`;
			})
		);
		await ctx.reply(`Grupuri:\n\n${lines.join('\n')}`, { parse_mode: 'HTML' });
	});

	/**
	 * Creates volunteer accounts for a registered group's members (admin only).
	 * Rosters come from tracked interactions + current chat administrators.
	 */
	bot.command('sync', async (ctx) => {
		const admin = await requireAdmin(ctx);
		if (!admin) return;
		if (ctx.chat?.type !== 'group' && ctx.chat?.type !== 'supergroup') {
			await ctx.reply('Folosește /sync într-un grup.');
			return;
		}

		const registered = await service.getGroupByChatId(ctx.chat.id);
		if (!registered) {
			await ctx.reply('Grupul nu e înregistrat. Rulează întâi /setgrup.');
			return;
		}

		// Pull current admins so they're always in the roster.
		try {
			const admins = await ctx.api.getChatAdministrators(ctx.chat.id);
			for (const m of admins) {
				if (m.user.is_bot) continue;
				await service.upsertChatMember({
					chatId: ctx.chat.id,
					userId: m.user.id,
					firstName: m.user.first_name,
					lastName: m.user.last_name,
					username: m.user.username,
					status: m.status
				});
			}
		} catch {
			await ctx.reply(
				'Nu am putut citi lista de administratori (verifică permisiunile botului). ' +
					'Continui cu membrii observați din conversații.'
			);
		}

		const result = await service.syncGroup(ctx.chat.id);
		const summary = `Sincronizare grup «${esc(registered.title ?? `#${ctx.chat.id}`)}»:
• ${result.created.length} conturi noi create
• ${result.existing.length} conturi deja existente`;
		await ctx.reply(summary, { parse_mode: 'HTML' });
	});

	// /sarcina_<id> shortcut messages
	bot.hears(/^\/sarcina_(\d+)(@\S+)?$/, async (ctx) => {
		const v = await knownVolunteer(ctx);
		if (!v) return;
		await replyTask(ctx, service, Number(ctx.match[1]), await viewer(v));
	});

	return bot;
}
