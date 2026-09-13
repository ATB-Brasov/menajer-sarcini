<script lang="ts">
	import { resolve } from '$app/paths';
	import { invalidateAll } from '$app/navigation';
	import { api, ApiError, ROLE_LABELS, formatDate } from '$lib/api';
	import { POINTS_REASON_LABELS, type AppNotification, type PointsEvent } from '$lib/types';
	import TelegramWidget from '$lib/components/TelegramWidget.svelte';
	import { haptic, type WidgetUser } from '$lib/telegram';

	const botUser = import.meta.env.VITE_BOT_USERNAME as string | undefined;

	let { data } = $props();

	let me = $derived(data.volunteer);
	let error = $state<string | null>(null);
	let notice = $state<string | null>(null);

	// --- points ledger + notifications (client-side fetch) ---
	let events = $state<PointsEvent[]>([]);
	let notifications = $state<AppNotification[]>([]);
	let historyLoaded = $state(false);

	$effect(() => {
		if (!me || historyLoaded) return;
		historyLoaded = true;
		void (async () => {
			try {
				const [points, notifs] = await Promise.all([api.getPoints(), api.myNotifications()]);
				events = points.events;
				notifications = notifs;
			} catch {
				// non-critical: the page works without the history
			}
		})();
	});

	// --- change password ---
	let currentPassword = $state('');
	let newPassword = $state('');
	let confirmPassword = $state('');
	let changing = $state(false);

	async function changePassword() {
		if (changing) return;
		if (newPassword.length < 8) {
			error = 'Parola trebuie să aibă cel puțin 8 caractere';
			return;
		}
		if (newPassword !== confirmPassword) {
			error = 'Parolele nu coincid';
			return;
		}
		changing = true;
		error = null;
		notice = null;
		try {
			await api.changePassword(me?.hasPassword ? currentPassword : undefined, newPassword);
			haptic('success');
			currentPassword = '';
			newPassword = '';
			confirmPassword = '';
			notice = 'Parola a fost schimbată.';
			await invalidateAll();
		} catch (err) {
			haptic('error');
			error =
				err instanceof ApiError ? err.message : err instanceof Error ? err.message : String(err);
		} finally {
			changing = false;
		}
	}

	// --- link Telegram ---
	let linking = $state(false);

	async function linkTelegram(_user: WidgetUser) {
		linking = true;
		error = null;
		notice = null;
		try {
			await api.linkTelegram(_user);
			haptic('success');
			notice = 'Contul tău a fost legat de Telegram.';
			await invalidateAll();
		} catch (err) {
			haptic('error');
			error =
				err instanceof ApiError ? err.message : err instanceof Error ? err.message : String(err);
		} finally {
			linking = false;
		}
	}

	async function logout() {
		try {
			await api.logout();
		} finally {
			window.location.href = resolve('/');
		}
	}
</script>

<h1 class="pt-2 pb-3 text-xl font-bold">Contul meu</h1>

{#if me}
	<div class="bg-tg-section mb-4 rounded-lg p-3 text-sm">
		<dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
			<dt class="text-hint">Nume</dt>
			<dd>{me.firstName ?? '—'} {me.lastName ?? ''}</dd>
			<dt class="text-hint">Email</dt>
			<dd>{me.email ?? '—'}</dd>
			<dt class="text-hint">Telegram</dt>
			<dd>{me.username ? `@${me.username}` : me.telegramId ? `#${me.telegramId}` : 'nelegat'}</dd>
			<dt class="text-hint">Rol</dt>
			<dd>{ROLE_LABELS[me.role]}</dd>
			<dt class="text-hint">Puncte</dt>
			<dd>{me.points}</dd>
			<dt class="text-hint">Înregistrat</dt>
			<dd>{formatDate(me.createdAt)}</dd>
		</dl>
	</div>
{/if}

{#if error}
	<p class="text-danger">{error}</p>
{/if}
{#if notice}
	<p class="text-tg-success">{notice}</p>
{/if}

{#if me && !me.telegramId && botUser}
	<div class="flex flex-col items-center gap-1.5 py-3">
		<span class="text-hint text-xs">Leagă-ți contul de Telegram ca să te autentifici rapid:</span>
		{#if !linking}
			<TelegramWidget onLogin={linkTelegram} />
		{:else}
			<span class="text-hint text-xs">Se leagă…</span>
		{/if}
	</div>
{/if}

<form class="flex flex-col gap-2 pt-2" onsubmit={(e) => e.preventDefault()}>
	{#if me?.hasPassword}
		<input
			type="password"
			autocomplete="current-password"
			placeholder="Parola curentă"
			bind:value={currentPassword}
		/>
	{/if}
	<input
		type="password"
		autocomplete="new-password"
		placeholder="Parola nouă (min 8)"
		bind:value={newPassword}
	/>
	<input
		type="password"
		autocomplete="new-password"
		placeholder="Confirmă parola nouă"
		bind:value={confirmPassword}
	/>
	<button
		type="submit"
		onclick={changePassword}
		disabled={changing || !newPassword || newPassword !== confirmPassword}
	>
		{changing ? 'Se salvează…' : 'Schimbă parola'}
	</button>
</form>

<button class="bg-tg-secondary text-tg-danger mt-4 w-full" onclick={logout}>Deconectare</button>

{#if events.length > 0}
	<h2 class="text-tg-hint pt-5 pb-2 text-base font-semibold">Istoric puncte</h2>
	<ul>
		{#each events as event (event.id)}
			<li class="border-tg-separator flex items-center gap-2 border-b py-2 text-sm last:border-b-0">
				<span class="text-tg-success font-semibold">+{event.amount}</span>
				<span class="min-w-0 flex-1">
					{POINTS_REASON_LABELS[event.reason] ?? event.reason}
					<a class="text-tg-link" href={resolve(`/tasks/${event.taskId}`)}>#{event.taskId}</a>
				</span>
				<span class="text-hint shrink-0 text-xs">{formatDate(event.createdAt)}</span>
			</li>
		{/each}
	</ul>
{/if}

{#if notifications.length > 0}
	<h2 class="text-tg-hint pt-5 pb-2 text-base font-semibold">Notificări</h2>
	<ul>
		{#each notifications as notification (notification.id)}
			<li class="border-tg-separator border-b py-2 text-sm last:border-b-0">
				<p>{notification.text}</p>
				<p class="text-hint text-xs">{formatDate(notification.createdAt)}</p>
			</li>
		{/each}
	</ul>
{/if}
