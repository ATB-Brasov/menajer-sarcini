<script lang="ts">
	import { listTasks, STATUS_LABELS, type Task } from '$lib/api';

	let tasks = $state<Task[]>([]);
	let error = $state<string | null>(null);
	let loading = $state(true);

	async function load() {
		loading = true;
		error = null;
		try {
			tasks = await listTasks();
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
		} finally {
			loading = false;
		}
	}

	load();
</script>

<h1>ATBot — Sarcini</h1>

{#if loading}
	<p>Se încarcă…</p>
{:else if error}
	<p class="error">
		Nu m-am putut conecta la API: {error}
		<br />
		Asigură-te că botul rulează și expune API-ul REST.
	</p>
{:else if tasks.length === 0}
	<p>Nu există sarcini.</p>
{:else}
	<ul>
		{#each tasks as task (task.id)}
			<li>
				<strong>#{task.id} {task.title}</strong>
				— {STATUS_LABELS[task.status]} · {task.points} puncte
			</li>
		{/each}
	</ul>
{/if}

<style>
	.error {
		color: crimson;
	}
	ul {
		list-style: none;
		padding: 0;
	}
	li {
		padding: 0.5rem 0;
		border-bottom: 1px solid #eee;
	}
</style>
