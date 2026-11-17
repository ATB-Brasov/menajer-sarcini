<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { api, isAdmin } from '$lib/api';
	import TaskCard from '$lib/components/TaskCard.svelte';
	import SegmentedControl from '$lib/components/SegmentedControl.svelte';
	import StatsModule from '$lib/components/StatsModule.svelte';
	import NewTaskModal from '$lib/components/NewTaskModal.svelte';
	import TaskListControls from '$lib/components/TaskListControls.svelte';
	import {
		compareTasks,
		SORT_DEFAULT_DIR,
		type SortDirection,
		type TaskSortKey,
		type ImportanceFilter
	} from '$lib/types';

	let { data } = $props();

	// Tasks and stats are rendered server-side (see +page.server.ts) — no empty
	// first paint, and every number on screen comes from the same summary.
	let tasks = $derived(data.tasks);
	let summary = $derived(data.summary);
	let me = $derived(data.volunteer);
	let candidateTaskIds = $derived(data.candidateTaskIds);
	let error = $state<string | null>(null);
	let showNewTask = $state(false);

	// --- ownership/status split (client-side; the full list is small) ---
	type Tab = 'mine' | 'available';
	let tab = $state<Tab>('mine');
	let showFinished = $state(false);
	let sort = $state<TaskSortKey>('relevance');
	let sortDir = $state<SortDirection>(SORT_DEFAULT_DIR.id);
	let importance = $state<ImportanceFilter>('all');

	function onsort(key: TaskSortKey) {
		sort = key;
		if (key !== 'relevance') sortDir = SORT_DEFAULT_DIR[key];
	}

	/** My tasks not yet completed: working first, then other active, by id. */
	const statusRank = { working: 0, idle: 1, canceled: 2, stale: 3, finished: 4 } as const;
	const isMine = (t: (typeof tasks)[number]) => me !== null && t.assigneeIds.includes(me.id);
	const myActive = $derived(
		tasks
			.filter((t) => isMine(t) && t.status !== 'finished')
			.sort((a, b) => statusRank[a.status] - statusRank[b.status] || a.id - b.id)
	);
	const myFinished = $derived(
		tasks.filter((t) => isMine(t) && t.status === 'finished').sort((a, b) => b.id - a.id)
	);
	/**
	 * Unclaimed tasks still up for grabs, including curated ones: a task marked
	 * `requiresApproval` is subscribed to with «Mă ofer» and the admin picks who
	 * does it from the pool (candidateCount tracks how many raised a hand).
	 */
	const available = $derived(
		tasks.filter(
			(t) =>
				t.status === 'idle' &&
				!isMine(t) &&
				(t.neededAssignees === null || t.assigneeIds.length < t.neededAssignees)
		)
	);

	/** The visible list for the current tab (mine keeps its working-first order). */
	const listTasks = $derived(
		tab === 'mine'
			? myActive
			: (() => {
					const filtered =
						importance === 'all' ? available : available.filter((t) => t.importance === importance);
					return [...filtered].sort((a, b) => compareTasks(a, b, sort, sortDir));
				})()
	);
	const offered = $derived((taskId: number) => candidateTaskIds.includes(taskId));

	const points = $derived(me?.points ?? 0);
	const canCreate = $derived(me !== null && isAdmin(me.role));

	// Same round-trip as the rest of the app: mutate, then invalidateAll() to
	// re-run the server load (which recomputes tasks + summary together).
	async function act(id: number, action: (id: number) => Promise<unknown>) {
		error = null;
		try {
			await action(id);
			await invalidateAll();
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
		}
	}

	const accept = (id: number) => act(id, api.claimTask);
	const hand = async (id: number) => {
		error = null;
		try {
			await api.raiseHand(id);
			await invalidateAll();
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
		}
	};
	const finish = (id: number) => act(id, api.finishTask);
</script>

<StatsModule {points} {summary} />

<SegmentedControl
	value={tab}
	mineCount={myActive.length}
	availableCount={available.length}
	onchange={(t) => (tab = t)}
/>

{#if error}
	<p class="text-danger pt-3">{error}</p>
{/if}

{#if tab === 'mine'}
	<!-- "Ale mele": my active tasks, then a collapsed completed disclosure -->
	<ul class="flex flex-col gap-2 pt-3">
		{#each listTasks as task (task.id)}
			<TaskCard {task} meId={me?.id ?? null} onaccept={accept} onfinish={finish} />
		{/each}
	</ul>
	{#if myActive.length === 0}
		<p class="text-hint pt-4 text-center text-sm">
			Nu ai sarcini în lucru. Vezi tab-ul „Disponibile” ca să iei una.
		</p>
	{/if}
	{#if myFinished.length > 0}
		<button
			type="button"
			class="text-hint mx-auto mt-4 flex items-center gap-1 bg-transparent text-sm"
			onclick={() => (showFinished = !showFinished)}
		>
			<span class="inline-block {showFinished ? 'rotate-90' : ''} transition-transform">›</span>
			arată terminate ({myFinished.length})
		</button>
		{#if showFinished}
			<ul class="flex flex-col gap-2 pt-3">
				{#each myFinished as task (task.id)}
					<TaskCard {task} meId={me?.id ?? null} onaccept={accept} onfinish={finish} />
				{/each}
			</ul>
		{/if}
	{/if}
{:else}
	<!-- "Disponibile": unclaimed tasks -->
	<TaskListControls
		{sort}
		{sortDir}
		{importance}
		onsort={(k) => onsort(k)}
		ondir={(d) => (sortDir = d)}
		onimportance={(u) => (importance = u)}
	/>
	{#if listTasks.length === 0}
		<p class="text-hint pt-4 text-center text-sm">
			Nu există sarcini disponibile acum. Revino mai târziu.
		</p>
	{:else}
		<ul class="flex flex-col gap-2 pt-3">
			{#each listTasks as task (task.id)}
				<TaskCard
					{task}
					meId={me?.id ?? null}
					offered={offered(task.id)}
					onaccept={accept}
					onfinish={finish}
					onhand={hand}
				/>
			{/each}
		</ul>
	{/if}
{/if}

{#if canCreate}
	<!-- FAB anchored above the bottom tab bar -->
	<button
		type="button"
		class="fixed z-40 flex h-14 w-14 items-center justify-center rounded-full text-3xl leading-none shadow-lg"
		style="right: max(1rem, calc(50% - 13rem)); bottom: calc(4.5rem + var(--tg-bottom-inset, 0px));"
		aria-label="Sarcină nouă"
		onclick={() => (showNewTask = true)}
	>
		+
	</button>
{/if}

{#if showNewTask}
	<NewTaskModal onclose={() => (showNewTask = false)} oncreated={() => invalidateAll()} />
{/if}
