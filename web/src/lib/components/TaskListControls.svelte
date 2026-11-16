<script lang="ts">
	import {
		TASK_SORT_OPTIONS,
		IMPORTANCE_LABELS,
		type SortDirection,
		type TaskImportance,
		type TaskSortKey,
		type ImportanceFilter
	} from '$lib/types';

	/** Importance levels in rank order (keys of the labels map). */
	const IMPORTANCE_LEVELS = Object.keys(IMPORTANCE_LABELS) as TaskImportance[];

	let {
		sort,
		sortDir,
		importance,
		onsort,
		ondir,
		onimportance
	}: {
		sort: TaskSortKey;
		sortDir: SortDirection;
		importance: ImportanceFilter;
		onsort: (key: TaskSortKey) => void;
		ondir: (dir: SortDirection) => void;
		onimportance: (value: ImportanceFilter) => void;
	} = $props();
</script>

<div class="flex flex-col gap-1.5">
	<div class="flex gap-2 overflow-x-auto pb-0.5">
		{#each TASK_SORT_OPTIONS as opt (opt.id)}
			<button
				type="button"
				class="chip {sort === opt.id ? 'chip-active' : ''}"
				onclick={() => onsort(opt.id)}
			>
				{opt.label}
			</button>
		{/each}
	</div>
	{#if sort !== 'relevance'}
		<div class="flex gap-2 overflow-x-auto pb-0.5">
			<button
				type="button"
				class="chip {sortDir === 'asc' ? 'chip-active' : ''}"
				onclick={() => ondir('asc')}
			>
				↑ Crescător
			</button>
			<button
				type="button"
				class="chip {sortDir === 'desc' ? 'chip-active' : ''}"
				onclick={() => ondir('desc')}
			>
				↓ Descrescător
			</button>
		</div>
	{/if}
	<!-- Importance filter: five options no longer fit as chips, so a dropdown. -->
	<select
		class="text-sm"
		aria-label="Filtrează după importanță"
		value={importance}
		onchange={(e) => onimportance(e.currentTarget.value as ImportanceFilter)}
	>
		<option value="all">Toate importanțele</option>
		{#each IMPORTANCE_LEVELS as level (level)}
			<option value={level}>{IMPORTANCE_LABELS[level]}</option>
		{/each}
	</select>
</div>
