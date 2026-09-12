<script lang="ts">
	import { resolve } from '$app/paths';
	import { goto } from '$app/navigation';
	import { api, STATUS_LABELS, isAdmin, type Task, type Volunteer } from '$lib/api';
	import { initTelegram, getStartParam } from '$lib/telegram';

	initTelegram();

	// Deep link from a group edit button: t.me/<bot>/<app>?startapp=task-<id>
	const startMatch = getStartParam()?.match(/^task-(\d+)$/);
	if (startMatch) void goto(resolve(`/tasks/${startMatch[1]}`));

	let tasks = $state<Task[]>([]);
	let points = $state(0);
	let me = $state<Volunteer | null>(null);
	let error = $state<string | null>(null);
	let loading = $state(true);
	let newTitle = $state('');
	let creating = $state(false);

	const canCreate = $derived(me !== null && isAdmin(me.role));

	async function load() {
		loading = true;
		error = null;
		try {
			[tasks, points, me] = await Promise.all([
				api.listTasks(),
				api.getPoints().then((r) => r.points),
				api.me().catch(() => null)
			]);
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
		} finally {
			loading = false;
		}
	}

	async function create() {
		if (!newTitle.trim() || creating) return;
		creating = true;
		try {
			await api.createTask(newTitle.trim());
			newTitle = '';
			await load();
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
		} finally {
			creating = false;
		}
	}

	load();
</script>

<h1>ATBot — Sarcini</h1>

<p class="points">
	Punctele tale: <strong>{points}</strong>
	· <a href={resolve('/voluntari')}>voluntari</a>
</p>

{#if canCreate}
	<form
		onsubmit={(e) => {
			e.preventDefault();
			create();
		}}
	>
		<input type="text" placeholder="Sarcină nouă…" bind:value={newTitle} maxlength={200} />
		<button type="submit" disabled={creating || !newTitle.trim()}>Adaugă</button>
	</form>
{/if}

{#if loading}
	<p class="muted">Se încarcă…</p>
{:else if error}
	<p class="error">{error}</p>
{:else if tasks.length === 0}
	<p class="muted">Nu există sarcini.</p>
{:else}
	<ul>
		{#each tasks as task (task.id)}
			<li>
				<a href={resolve(`/tasks/${task.id}`)}>
					<strong>#{task.id} {task.title}</strong>
				</a>
				<span class="badge {task.status}">{STATUS_LABELS[task.status]}</span>
				<span class="pts muted">{task.points} pts</span>
			</li>
		{/each}
	</ul>
{/if}

<style>
	h1 {
		font-size: 1.3rem;
	}
	.points {
		color: var(--tg-hint);
	}
	form {
		display: flex;
		gap: 0.5rem;
		margin-bottom: 1rem;
	}
	input {
		flex: 1;
	}
	ul {
		list-style: none;
		padding: 0;
	}
	li {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		padding: 0.6rem 0;
		border-bottom: 1px solid var(--tg-separator);
	}
	li a {
		flex: 1;
		color: inherit;
		text-decoration: none;
	}
	.pts {
		font-size: 0.85rem;
	}
</style>
