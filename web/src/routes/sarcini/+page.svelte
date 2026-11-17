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
		IMPORTANCE_LABELS,
		TASK_SORT_OPTIONS,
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

	// One compact summary bar replaces the old three chip rows; filters, tags
	// and sort unfold from it so a phone screen isn't crammed by default.
	let controlsOpen = $state(false);
	let tagsOpen = $state(false);

	/** Everything off the defaults, shown in the collapsed bar after the filter name. */
	const activeSummary = $derived.by(() => {
		const parts: string[] = [];
		if (tag !== null) parts.push(`#${tag}`);
		if (importance !== 'all') parts.push(IMPORTANCE_LABELS[importance]);
		if (sort !== 'relevance') {
			const label = TASK_SORT_OPTIONS.find((opt) => opt.id === sort)?.label ?? '';
			parts.push(`${label} ${sortDir === 'asc' ? '↑' : '↓'}`);
		}
		return parts;
	});
	const isDefaultView = $derived(
		filter === 'active' && tag === null && importance === 'all' && sort === 'relevance'
	);
	const filterLabel = $derived(FILTERS.find((f) => f.id === filter)?.label ?? FILTERS[0].label);

	/** Back to the first paint: default filter, no tag, importance or sort. */
	function resetFilters() {
		filter = 'active';
		tag = null;
		sort = 'relevance';
		sortDir = SORT_DEFAULT_DIR.id;
		importance = 'all';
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

	/** Tags beyond the first batch hide behind a disclosure so the panel stays short. */
	const TAG_PREVIEW = 8;
	const visibleTags = $derived(tagsOpen ? allTags : allTags.slice(0, TAG_PREVIEW));
	const hiddenTagCount = $derived(Math.max(0, allTags.length - TAG_PREVIEW));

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
	const offered = $derived.by(() => (taskId: number) => candidateTaskIds.includes(taskId));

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

<!-- Single primary control: the current filter, what else is active and how
	many results it yields — everything else unfolds from here. -->
<div class="filter-bar">
	<button
		type="button"
		class="filter-summary"
		aria-expanded={controlsOpen}
		aria-controls="sarcini-controls"
		onclick={() => (controlsOpen = !controlsOpen)}
	>
		<span class="filter-summary-main">
			<span class="filter-summary-title">{filterLabel}</span>
			{#if activeSummary.length > 0}
				<span class="filter-summary-detail">· {activeSummary.join(' · ')}</span>
			{/if}
		</span>
		<span class="filter-summary-meta">
			<span class="filter-summary-count"
				>{filtered.length} {filtered.length === 1 ? 'rezultat' : 'rezultate'}</span
			>
			<span class={['filter-summary-chevron', { open: controlsOpen }]} aria-hidden="true">▾</span>
		</span>
	</button>
	{#if !isDefaultView}
		<button type="button" class="filter-reset" onclick={resetFilters}>Resetează</button>
	{/if}
</div>

<!-- Always rendered so aria-controls always resolves; `hidden` only toggles it. -->
<div id="sarcini-controls" hidden={!controlsOpen}>
	<div class="controls-panel">
		<div class="chips" role="group" aria-label="Filtrează după starea sarcinii">
			{#each FILTERS as f (f.id)}
				<button
					type="button"
					class="chip chip-tap {filter === f.id ? 'chip-active' : 'chip-idle'}"
					aria-pressed={filter === f.id}
					onclick={() => (filter = f.id)}
				>
					{f.label}
				</button>
			{/each}
		</div>

		{#if allTags.length > 0}
			<div role="group" aria-label="Filtrează după etichetă">
				<div class="chips">
					<button
						type="button"
						class="chip chip-tap {tag === null ? 'chip-active' : 'chip-idle'}"
						aria-pressed={tag === null}
						onclick={() => (tag = null)}
					>
						toate tagurile
					</button>
					{#each visibleTags as t (t)}
						<button
							type="button"
							class="chip chip-tap {tag === t ? 'chip-active' : 'chip-idle'}"
							aria-pressed={tag === t}
							onclick={() => (tag = tag === t ? null : t)}
						>
							#{t}
						</button>
					{/each}
				</div>
				{#if hiddenTagCount > 0}
					<button
						type="button"
						class="tags-more"
						aria-expanded={tagsOpen}
						onclick={() => (tagsOpen = !tagsOpen)}
					>
						{tagsOpen
							? 'Mai puține etichete'
							: `Încă ${hiddenTagCount} ${hiddenTagCount === 1 ? 'etichetă' : 'etichete'}`}
					</button>
				{/if}
			</div>
		{/if}

		<TaskListControls
			inline
			{sort}
			{sortDir}
			{importance}
			onsort={(k) => onsort(k)}
			ondir={(d) => (sortDir = d)}
			onimportance={(v) => (importance = v)}
		/>
	</div>
</div>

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

<style>
	.filter-bar {
		display: flex;
		align-items: stretch;
		gap: 0.5rem;
		margin-bottom: 0.75rem;
	}

	/* Fixed height + truncation: the bar keeps its box while the summary text
		and the result count change underneath it. */
	.filter-summary {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		flex: 1;
		min-width: 0;
		min-height: 44px;
		padding: 0.4rem 0.75rem;
		background: var(--tg-secondary-bg);
		color: var(--tg-text);
		border: 1px solid var(--tg-separator);
		border-radius: 12px;
		font-size: 0.9rem;
		text-align: left;
		touch-action: manipulation;
	}

	.filter-summary:hover {
		background: color-mix(in srgb, var(--tg-hint) 12%, var(--tg-secondary-bg));
	}

	.filter-summary:focus-visible,
	.filter-reset:focus-visible,
	.tags-more:focus-visible,
	.chip-tap:focus-visible {
		outline: 2px solid var(--tg-accent);
		outline-offset: 2px;
	}

	.filter-summary-main {
		display: flex;
		align-items: baseline;
		gap: 0.35rem;
		flex: 1;
		min-width: 0;
	}

	.filter-summary-title {
		font-weight: 600;
		white-space: nowrap;
		flex-shrink: 0;
	}

	.filter-summary-detail {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--tg-hint);
		font-size: 0.85rem;
	}

	.filter-summary-meta {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		flex-shrink: 0;
	}

	.filter-summary-count {
		color: var(--tg-hint);
		font-size: 0.8rem;
		white-space: nowrap;
		font-variant-numeric: tabular-nums;
	}

	.filter-summary-chevron {
		color: var(--tg-hint);
		font-size: 0.75rem;
		transition: transform 150ms ease;
	}

	.filter-summary-chevron.open {
		transform: rotate(180deg);
	}

	.filter-reset {
		min-height: 44px;
		padding: 0.35rem 0.85rem;
		background: var(--tg-secondary-bg);
		color: var(--tg-link);
		border-radius: 12px;
		font-size: 0.85rem;
		font-weight: 500;
		white-space: nowrap;
		touch-action: manipulation;
	}

	.filter-reset:hover {
		background: color-mix(in srgb, var(--tg-accent) 14%, var(--tg-secondary-bg));
	}

	.controls-panel {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
		padding-bottom: 0.75rem;
	}

	/* Chips wrap onto new lines instead of scrolling sideways off-screen. */
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}

	/* Same box whether active or not (colour only), so toggling never shifts
		the layout; 44px keeps every chip at the touch-target floor. */
	.chip-tap {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-height: 44px;
		padding: 0.35rem 0.9rem;
		touch-action: manipulation;
	}

	.chip-idle:hover {
		background: color-mix(in srgb, var(--tg-hint) 14%, var(--tg-secondary-bg));
		color: var(--tg-text);
	}

	.tags-more {
		align-self: flex-start;
		min-height: 44px;
		padding: 0.35rem 0.75rem;
		background: transparent;
		color: var(--tg-link);
		border-radius: 10px;
		font-size: 0.85rem;
		font-weight: 500;
		touch-action: manipulation;
	}

	.tags-more:hover {
		background: var(--tg-secondary-bg);
	}

	@media (prefers-reduced-motion: reduce) {
		.filter-summary-chevron {
			transition: none;
		}
	}
</style>
