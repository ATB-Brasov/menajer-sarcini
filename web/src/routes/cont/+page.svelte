<script lang="ts">
	import { resolve } from '$app/paths';
	import { invalidateAll } from '$app/navigation';
	import { api, ApiError, ROLE_LABELS, formatDate, type Department } from '$lib/api';
	import {
		POINTS_REASON_LABELS,
		type AppNotification,
		type NotificationOverride,
		type PointsEvent,
		type ProjectSummary,
		type Tag
	} from '$lib/types';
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

	// --- notification preferences (Robotyaga §8/§9) ---
	let overrides = $state<NotificationOverride[]>([]);
	let departments = $state<Department[]>([]);
	let projects = $state<ProjectSummary[]>([]);
	let tagRegistry = $state<Tag[]>([]);
	let followInput = $state('');
	let prefsLoaded = $state(false);
	let busyPref = $state(false);

	$effect(() => {
		if (!me || prefsLoaded) return;
		prefsLoaded = true;
		void (async () => {
			try {
				const [ov, depts, projs, tagRows] = await Promise.all([
					api.listNotificationOverrides(),
					api.listDepartments(),
					api.listProjects(),
					api.listTags()
				]);
				overrides = ov;
				departments = depts;
				projects = projs;
				tagRegistry = tagRows;
			} catch {
				// non-critical: the preferences section renders with what it has
			}
		})();
	});

	const overrideMap = $derived(
		new Map(overrides.map((o) => [`${o.scopeKind}:${o.scopeId}`, o.mode]))
	);
	const tagOverrides = $derived(overrides.filter((o) => o.scopeKind === 'tag'));
	const registryNames = $derived([...new Set(tagRegistry.map((t) => t.name))].sort());
	/** Archived projects keep their rows only while I have an override there. */
	const visibleProjects = $derived(
		projects.filter((p) => p.status === 'active' || overrideMap.has(`project:${p.id}`))
	);

	const modeFor = (kind: 'department' | 'project', id: number): string =>
		overrideMap.get(`${kind}:${id}`) ?? '';
	/** Display label; falls back to the id only when the registry row is gone. */
	const tagLabel = (id: number): string => {
		const t = tagRegistry.find((r) => r.id === id);
		return t ? `#${t.name}` : `#${id}`;
	};
	const tagNameOf = (id: number): string | null =>
		tagRegistry.find((r) => r.id === id)?.name ?? null;

	/** mode '' → clears back to the urgent-only default. */
	async function changeOverride(
		target: { scopeKind: 'department' | 'project' | 'tag'; scopeId?: number; tag?: string },
		mode: string
	): Promise<void> {
		if (busyPref) return;
		busyPref = true;
		error = null;
		notice = null;
		try {
			overrides = mode
				? await api.setNotificationOverride(target, mode as 'all' | 'none')
				: await api.clearNotificationOverride(target);
			if (target.scopeKind === 'tag') {
				// follow may have just created the registry row — refresh the
				// name map so labels and the datalist stay truthful
				tagRegistry = await api.listTags();
			}
			haptic('success');
		} catch (err) {
			haptic('error');
			error = err instanceof Error ? err.message : String(err);
		} finally {
			busyPref = false;
		}
	}

	function setScope(kind: 'department' | 'project', scopeId: number, value: string): void {
		void changeOverride({ scopeKind: kind, scopeId }, value);
	}

	function setTag(id: number, value: string): void {
		const name = tagNameOf(id);
		if (!name) return;
		void changeOverride({ scopeKind: 'tag', tag: name }, value);
	}

	function followTag(): void {
		const name = followInput.trim();
		if (!name || busyPref) return;
		void changeOverride({ scopeKind: 'tag', tag: name }, 'all').then(() => {
			followInput = '';
		});
	}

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

<!-- Notification preferences (§8/§9): the write path for the discovery filter. -->
{#if me}
	<h2 class="text-tg-hint pt-5 pb-1 text-base font-semibold">Preferințe notificări</h2>
	<p class="text-hint pb-2 text-xs">
		Primești implicit doar sarcinile <strong>Urgent</strong>. „Toate" extinde un scop la orice
		importanță, „Fără" îl silențează — când regulile se contrazic, dacă tot vezi sarcina, regula
		care vrea să te anunțe câștigă.
	</p>

	<div class="bg-tg-section mb-3 rounded-lg p-3">
		<h3 class="text-tg-hint pb-1 text-sm font-semibold">Departamente</h3>
		{#if departments.length === 0}
			<p class="text-hint text-xs">Niciun departament.</p>
		{:else}
			{#each departments as d (d.id)}
				<div class="flex items-center justify-between gap-2 py-0.5 text-sm">
					<span class="min-w-0 truncate">{d.name}</span>
					<select
						class="w-32 shrink-0 text-sm"
						value={modeFor('department', d.id)}
						disabled={busyPref}
						onchange={(e) => setScope('department', d.id, e.currentTarget.value)}
					>
						<option value="">Implicit</option>
						<option value="all">Toate</option>
						<option value="none">Fără</option>
					</select>
				</div>
			{/each}
		{/if}
	</div>

	<div class="bg-tg-section mb-3 rounded-lg p-3">
		<h3 class="text-tg-hint pb-1 text-sm font-semibold">Proiecte</h3>
		{#if visibleProjects.length === 0}
			<p class="text-hint text-xs">Niciun proiect.</p>
		{:else}
			{#each visibleProjects as p (p.id)}
				<div class="flex items-center justify-between gap-2 py-0.5 text-sm">
					<span class="min-w-0 truncate">{p.title}</span>
					<select
						class="w-32 shrink-0 text-sm"
						value={modeFor('project', p.id)}
						disabled={busyPref}
						onchange={(e) => setScope('project', p.id, e.currentTarget.value)}
					>
						<option value="">Implicit</option>
						<option value="all">Toate</option>
						<option value="none">Fără</option>
					</select>
				</div>
			{/each}
		{/if}
	</div>

	<div class="bg-tg-section mb-3 rounded-lg p-3">
		<h3 class="text-tg-hint pb-1 text-sm font-semibold">Etichete</h3>
		{#if tagOverrides.length === 0}
			<p class="text-hint pb-1 text-xs">Nicio etichetă setată.</p>
		{:else}
			{#each tagOverrides as o (o.scopeId)}
				<div class="flex items-center justify-between gap-2 py-0.5 text-sm">
					<span class="min-w-0 truncate">{tagLabel(o.scopeId)}</span>
					<select
						class="w-32 shrink-0 text-sm"
						value={o.mode}
						disabled={busyPref}
						onchange={(e) => setTag(o.scopeId, e.currentTarget.value)}
					>
						<option value="">Implicit</option>
						<option value="all">Toate</option>
						<option value="none">Fără</option>
					</select>
				</div>
			{/each}
		{/if}
		<div class="flex gap-2 pt-2">
			<input
				class="min-w-0 flex-1"
				type="text"
				list="tag-names"
				placeholder="Urmărește o etichetă…"
				bind:value={followInput}
				maxlength={100}
			/>
			<button
				type="button"
				class="btn-small"
				disabled={busyPref || !followInput.trim()}
				onclick={followTag}>Urmărește</button
			>
		</div>
		<datalist id="tag-names">
			{#each registryNames as n (n)}
				<option value={n}></option>
			{/each}
		</datalist>
	</div>
{/if}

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
	<h2 class="text-tg-hint pt-5 pb-2 text-base font-semibold">Istoric notificări</h2>
	<ul>
		{#each notifications as notification (notification.id)}
			<li class="border-tg-separator border-b py-2 text-sm last:border-b-0">
				<p>{notification.text}</p>
				<p class="text-hint text-xs">{formatDate(notification.createdAt)}</p>
			</li>
		{/each}
	</ul>
{/if}
