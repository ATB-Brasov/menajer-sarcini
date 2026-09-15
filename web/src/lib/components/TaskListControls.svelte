<script lang="ts">
	import {
		TASK_SORT_OPTIONS,
		URGENCY_LABELS,
		type SortDirection,
		type TaskSortKey,
		type UrgencyFilter
	} from '$lib/types';

	let {
		sort,
		sortDir,
		urgency,
		onsort,
		ondir,
		onurgency
	}: {
		sort: TaskSortKey;
		sortDir: SortDirection;
		urgency: UrgencyFilter;
		onsort: (key: TaskSortKey) => void;
		ondir: (dir: SortDirection) => void;
		onurgency: (value: UrgencyFilter) => void;
	} = $props();

	const URGENCY_FILTERS: { id: UrgencyFilter; label: string }[] = [
		{ id: 'all', label: 'Toată urgența' },
		{ id: 'low', label: URGENCY_LABELS.low },
		{ id: 'normal', label: URGENCY_LABELS.normal },
		{ id: 'high', label: URGENCY_LABELS.high }
	];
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
	<div class="flex gap-2 overflow-x-auto pb-0.5">
		{#each URGENCY_FILTERS as u (u.id)}
			<button
				type="button"
				class="chip {urgency === u.id ? 'chip-active' : ''}"
				onclick={() => onurgency(u.id)}
			>
				{u.label}
			</button>
		{/each}
	</div>
</div>
