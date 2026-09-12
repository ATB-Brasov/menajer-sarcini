<script lang="ts">
	import { resolve } from '$app/paths';
	import { goto, invalidateAll } from '$app/navigation';
	import { api, isAdmin } from '$lib/api';
	import { getStartParam } from '$lib/telegram';
	import TaskCard from '$lib/components/TaskCard.svelte';
	import NewTaskModal from '$lib/components/NewTaskModal.svelte';

	// Deep link from a group edit button: t.me/<bot>/<app>?startapp=task-<id>
	const startMatch = getStartParam()?.match(/^task-(\d+)$/);
	if (startMatch) void goto(resolve(`/tasks/${startMatch[1]}`));

	let { data } = $props();

	// Tasks are rendered server-side (see +page.server.ts) — no empty first paint.
	let tasks = $derived(data.tasks);
	let me = $derived(data.volunteer);
	let error = $state<string | null>(null);
	let showNewTask = $state(false);

	// --- filters + pagination (client-side; the full list is small) ---
	type Filter = 'active' | 'mine' | 'all' | 'finished';
	const FILTERS: { id: Filter; label: string }[] = [
		{ id: 'active', label: 'Active' },
		{ id: 'mine', label: 'Ale mele' },
		{ id: 'all', label: 'Toate' },
		{ id: 'finished', label: 'Terminate' }
	];
	const EMPTY_HINT: Record<Filter, string> = {
		active: 'Nu există sarcini active.',
		mine: 'Nu ai sarcini.',
		all: 'Nu există sarcini.',
		finished: 'Nu există sarcini terminate.'
	};
	const PAGE_SIZE = 10;

	let filter = $state<Filter>('active');
	let limit = $state(PAGE_SIZE);

	function setFilter(f: Filter) {
		filter = f;
		limit = PAGE_SIZE;
	}

	/** Tasks accepted by me and still in work — highlighted at the top. */
	const myActive = $derived(
		me ? tasks.filter((t) => t.assigneeId === me.id && t.status === 'working') : []
	);
	const filtered = $derived.by(() => {
		switch (filter) {
			case 'active':
				return tasks.filter((t) => t.status === 'idle' || t.status === 'working');
			case 'mine':
				return me ? tasks.filter((t) => t.assigneeId === me.id) : [];
			case 'finished':
				return tasks.filter((t) => t.status === 'finished');
			default:
				return tasks;
		}
	});
	const visible = $derived(filtered.slice(0, limit));
	const remaining = $derived(filtered.length - visible.length);

	const points = $derived(me?.points ?? 0);
	const canCreate = $derived(me !== null && isAdmin(me.role));

	async function accept(id: number) {
		error = null;
		try {
			await api.acceptTask(id);
			await invalidateAll();
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
		}
	}

	async function finish(id: number) {
		error = null;
		try {
			await api.finishTask(id);
			await invalidateAll();
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
		}
	}
</script>

<h1 class="pt-2 pb-1 text-xl font-bold">ATBot — Sarcini</h1>

<p class="text-hint pb-3 text-sm">
	Punctele tale: <strong class="text-tg-text">{points}</strong>
	· <a href={resolve('/voluntari')}>voluntari</a>
	· <a href={resolve('/grupe')}>grupuri</a>
	· <a href={resolve('/cont')}>cont</a>
</p>

{#if myActive.length > 0}
	<section class="section-mine mb-5">
		<h2 class="text-hint py-2 text-xs font-semibold tracking-wide uppercase">Sarcinile mele</h2>
		<ul>
			{#each myActive as task (task.id)}
				<TaskCard {task} meId={me?.id ?? null} onaccept={accept} onfinish={finish} />
			{/each}
		</ul>
	</section>
{/if}

<section class="mb-2">
	<div class="flex items-baseline justify-between">
		<h2 class="text-hint py-1 text-xs font-semibold tracking-wide uppercase">Sarcini</h2>
		<span class="text-hint text-xs">{filtered.length}</span>
	</div>
	<div class="flex gap-2 overflow-x-auto pb-2">
		{#each FILTERS as f (f.id)}
			<button
				type="button"
				class="chip {filter === f.id ? 'chip-active' : ''}"
				onclick={() => setFilter(f.id)}
			>
				{f.label}
			</button>
		{/each}
	</div>
</section>

{#if error}
	<p class="text-danger">{error}</p>
{:else if visible.length === 0}
	<p class="text-hint">{EMPTY_HINT[filter]}</p>
{:else}
	<ul>
		{#each visible as task (task.id)}
			<TaskCard {task} meId={me?.id ?? null} onaccept={accept} onfinish={finish} />
		{/each}
	</ul>
	{#if remaining > 0}
		<button type="button" class="chip mt-3 w-full" onclick={() => (limit += PAGE_SIZE)}>
			Încarcă mai multe ({remaining})
		</button>
	{/if}
{/if}

{#if canCreate}
	<!-- FAB anchored to the content column on wide screens, viewport edge on phones -->
	<button
		type="button"
		class="fixed bottom-5 z-40 flex h-14 w-14 items-center justify-center rounded-full text-3xl leading-none shadow-lg"
		style="right: max(1rem, calc(50% - 13rem));"
		aria-label="Sarcină nouă"
		onclick={() => (showNewTask = true)}
	>
		+
	</button>
	<div class="h-16"></div>
{/if}

{#if showNewTask}
	<NewTaskModal onclose={() => (showNewTask = false)} oncreated={() => invalidateAll()} />
{/if}
