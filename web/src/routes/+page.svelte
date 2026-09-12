<script lang="ts">
	import { resolve } from '$app/paths';
	import { goto, invalidateAll } from '$app/navigation';
	import { browser } from '$app/environment';
	import { api, STATUS_LABELS, isAdmin, type Volunteer } from '$lib/api';
	import { initTelegram, getStartParam } from '$lib/telegram';

	initTelegram();

	// Deep link from a group edit button: t.me/<bot>/<app>?startapp=task-<id>
	const startMatch = getStartParam()?.match(/^task-(\d+)$/);
	if (startMatch) void goto(resolve(`/tasks/${startMatch[1]}`));

	let { data } = $props();

	// Tasks are rendered server-side (see +page.server.ts) — no empty first paint.
	let tasks = $derived(data.tasks);
	let me = $state<Volunteer | null>(null);
	let error = $state<string | null>(null);
	let newTitle = $state('');
	let creating = $state(false);

	const points = $derived(me?.points ?? 0);
	const canCreate = $derived(me !== null && isAdmin(me.role));

	// User identity only exists client-side (Telegram injects initData).
	if (browser) {
		api
			.me()
			.then((v) => (me = v))
			.catch(() => (me = null));
	}

	async function create() {
		if (!newTitle.trim() || creating) return;
		creating = true;
		error = null;
		try {
			await api.createTask(newTitle.trim());
			newTitle = '';
			await invalidateAll();
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
		} finally {
			creating = false;
		}
	}
</script>

<h1 class="pt-2 pb-1 text-xl font-bold">ATBot — Sarcini</h1>

<p class="text-hint pb-3 text-sm">
	Punctele tale: <strong class="text-tg-text">{points}</strong>
	· <a href={resolve('/voluntari')}>voluntari</a>
</p>

{#if canCreate}
	<form
		class="mb-4 flex gap-2"
		onsubmit={(e) => {
			e.preventDefault();
			create();
		}}
	>
		<input
			class="min-w-0 flex-1"
			type="text"
			placeholder="Sarcină nouă…"
			bind:value={newTitle}
			maxlength={200}
		/>
		<button type="submit" disabled={creating || !newTitle.trim()}>Adaugă</button>
	</form>
{/if}

{#if error}
	<p class="text-danger">{error}</p>
{:else if tasks.length === 0}
	<p class="text-hint">Nu există sarcini.</p>
{:else}
	<ul>
		{#each tasks as task (task.id)}
			<li class="flex items-center gap-2 border-b border-tg-separator py-3">
				<a class="min-w-0 flex-1 text-tg-text no-underline" href={resolve(`/tasks/${task.id}`)}>
					<strong>#{task.id} {task.title}</strong>
				</a>
				<span
					class="badge {task.status === 'working'
						? 'badge-working'
						: task.status === 'finished'
							? 'badge-finished'
							: task.status === 'canceled'
								? 'badge-canceled'
								: ''}">{STATUS_LABELS[task.status]}</span
				>
				<span class="text-hint w-14 text-right text-xs">{task.points} pts</span>
			</li>
		{/each}
	</ul>
{/if}
