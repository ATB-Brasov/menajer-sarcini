<script lang="ts">
	import { resolve } from '$app/paths';
	import { api, isAdmin } from '$lib/api';
	import { invalidateAll } from '$app/navigation';
	import TaskCard from '$lib/components/TaskCard.svelte';
	import TaskListControls from '$lib/components/TaskListControls.svelte';
	import { haptic } from '$lib/telegram';
	import {
		compareTasks,
		SORT_DEFAULT_DIR,
		type SortDirection,
		type TaskSortKey,
		type ImportanceFilter
	} from '$lib/types';

	let { data } = $props();

	let tasks = $derived(data.tasks);
	let me = $derived(data.volunteer);
	let candidateTaskIds = $derived(data.candidateTaskIds);
	let suggestions = $derived(data.suggestions);
	let error = $state<string | null>(null);

	/** Receiver-side decision from the suggestion list (§5.1). */
	async function decideSugg(taskId: number, accept: boolean) {
		if (busySugg) return;
		busySugg = true;
		error = null;
		try {
			await api.decideSuggestion(taskId, accept);
			haptic(accept ? 'success' : 'warning');
			await invalidateAll();
		} catch (e) {
			haptic('error');
			error = e instanceof Error ? e.message : String(e);
		} finally {
			busySugg = false;
		}
	}
	let busySugg = $state(false);

	// The four classic filters, for oversight/browsing (the dashboard covers
	// the "what should I do next" flow with its own split).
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

	let filter = $state<Filter>('active');
	let tag = $state<string | null>(null);
	let sort = $state<TaskSortKey>('relevance');
	let sortDir = $state<SortDirection>(SORT_DEFAULT_DIR.id);
	let importance = $state<ImportanceFilter>('all');

	function onsort(key: TaskSortKey) {
		sort = key;
		if (key !== 'relevance') sortDir = SORT_DEFAULT_DIR[key];
	}

	/** All tags in use, most common first (derived client-side). */
	const allTags = $derived.by(() => {
		const entries: [string, number][] = [];
		for (const t of tasks) {
			for (const tag of t.tags) {
				const found = entries.find(([key]) => key === tag);
				if (found) found[1]++;
				else entries.push([tag, 1]);
			}
		}
		return entries.sort((a, b) => b[1] - a[1]).map(([t]) => t);
	});

	const filtered = $derived.by(() => {
		const activeTag = tag;
		const base = (() => {
			switch (filter) {
				case 'active':
					return tasks.filter((t) => t.status === 'idle' || t.status === 'working');
				case 'mine':
					return me ? tasks.filter((t) => t.assigneeIds.includes(me.id)) : [];
				case 'finished':
					return tasks.filter((t) => t.status === 'finished');
				default:
					return tasks;
			}
		})();
		const byTag = activeTag === null ? base : base.filter((t) => t.tags.includes(activeTag));
		const byImportance =
			importance === 'all' ? byTag : byTag.filter((t) => t.importance === importance);
		return [...byImportance].sort((a, b) => compareTasks(a, b, sort, sortDir));
	});
	const offered = $derived((taskId: number) => candidateTaskIds.includes(taskId));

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

<div class="flex items-center justify-between pt-2 pb-3">
	<h1 class="text-xl font-bold">Toate sarcinile</h1>
	<div class="flex items-center gap-3 text-sm">
		<a class="text-tg-link no-underline" href={resolve('/etichete')}>Etichete</a>
		{#if me !== null && isAdmin(me.role)}
			<a class="text-tg-link no-underline" href={resolve('/cos')}>Coș de gunoi</a>
		{/if}
	</div>
</div>

<!-- Suggestion flow (§5.1/D9): these tasks are hidden from every list —
	this section is the only place they surface, for suggester + receivers. -->
{#if suggestions.length > 0}
	<section class="mb-4">
		<h2 class="text-tg-hint pb-2 text-sm font-semibold">Sugestii ({suggestions.length})</h2>
		<ul>
			{#each suggestions as { suggestion, task: t } (suggestion.id)}
				<li class="border-tg-separator border-b py-2 text-sm">
					<a class="text-tg-text block font-medium no-underline" href={resolve(`/tasks/${t.id}`)}
						>#{t.id} {t.title}</a
					>
					<span class="text-hint text-xs">
						{suggestion.suggestedBy === me?.id ? 'a ta' : 'primită'} · către «{suggestion.targetName ??
							`#${suggestion.targetId}`}» · {suggestion.status === 'pending'
							? 'în așteptare'
							: 'respinsă'}
					</span>
					{#if suggestion.status === 'pending' && suggestion.suggestedBy !== me?.id}
						<div class="flex gap-2 pt-1.5">
							<button
								type="button"
								class="btn-small flex-1"
								disabled={busySugg}
								onclick={() => decideSugg(t.id, true)}>Acceptă</button
							>
							<button
								type="button"
								class="btn-small bg-tg-secondary text-tg-danger flex-1"
								disabled={busySugg}
								onclick={() => decideSugg(t.id, false)}>Respinge</button
							>
						</div>
					{/if}
				</li>
			{/each}
		</ul>
	</section>
{/if}

<div class="flex gap-2 overflow-x-auto pb-3">
	{#each FILTERS as f (f.id)}
		<button
			type="button"
			class="chip {filter === f.id ? 'chip-active' : ''}"
			onclick={() => (filter = f.id)}
		>
			{f.label}
		</button>
	{/each}
</div>

{#if allTags.length > 0}
	<div class="flex gap-2 overflow-x-auto pb-3">
		<button
			type="button"
			class="chip {tag === null ? 'chip-active' : ''}"
			onclick={() => (tag = null)}
		>
			toate tagurile
		</button>
		{#each allTags as t (t)}
			<button
				type="button"
				class="chip {tag === t ? 'chip-active' : ''}"
				onclick={() => (tag = tag === t ? null : t)}
			>
				#{t}
			</button>
		{/each}
	</div>
{/if}

<TaskListControls
	{sort}
	{sortDir}
	{importance}
	onsort={(k) => onsort(k)}
	ondir={(d) => (sortDir = d)}
	onimportance={(v) => (importance = v)}
/>

{#if error}
	<p class="text-danger">{error}</p>
{:else if filtered.length === 0}
	<p class="text-hint">{EMPTY_HINT[filter]}</p>
{:else}
	<ul class="flex flex-col gap-2">
		{#each filtered as task (task.id)}
			<TaskCard
				{task}
				meId={me?.id ?? null}
				onaccept={accept}
				onfinish={finish}
				onhand={hand}
				offered={offered(task.id)}
			/>
		{/each}
	</ul>
{/if}
