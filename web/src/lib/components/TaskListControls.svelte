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
		onimportance,
		inline = false
	}: {
		sort: TaskSortKey;
		sortDir: SortDirection;
		importance: ImportanceFilter;
		onsort: (key: TaskSortKey) => void;
		ondir: (dir: SortDirection) => void;
		onimportance: (value: ImportanceFilter) => void;
		/**
		 * Render the controls open without the summary toggle, for embedding in a
		 * page-level expandable panel (the tasks list has one primary control).
		 */
		inline?: boolean;
	} = $props();

	const uid = $props.id();
	const panelId = `${uid}-sort-panel`;

	let expanded = $state(false);

	const sortLabel = $derived(
		TASK_SORT_OPTIONS.find((opt) => opt.id === sort)?.label ?? TASK_SORT_OPTIONS[0].label
	);
	const importanceLabel = $derived(
		importance === 'all' ? 'Toate importanțele' : IMPORTANCE_LABELS[importance]
	);
	/** One line of current state; the collapsed bar truncates it, so its box never jumps. */
	const summary = $derived(
		sort === 'relevance'
			? `${sortLabel} · ${importanceLabel}`
			: `${sortLabel} ${sortDir === 'asc' ? '↑' : '↓'} · ${importanceLabel}`
	);
</script>

{#snippet controls()}
	<div class="controls" role="group" aria-label="Sortare și importanță">
		<div class="chips" role="group" aria-label="Ordonează după">
			{#each TASK_SORT_OPTIONS as opt (opt.id)}
				<button
					type="button"
					class="chip chip-tap {sort === opt.id ? 'chip-active' : 'chip-idle'}"
					aria-pressed={sort === opt.id}
					onclick={() => onsort(opt.id)}
				>
					{opt.label}
				</button>
			{/each}
		</div>
		{#if sort !== 'relevance'}
			<div class="chips" role="group" aria-label="Direcția ordinii">
				<button
					type="button"
					class="chip chip-tap {sortDir === 'asc' ? 'chip-active' : 'chip-idle'}"
					aria-pressed={sortDir === 'asc'}
					onclick={() => ondir('asc')}
				>
					<span aria-hidden="true">↑</span> Crescător
				</button>
				<button
					type="button"
					class="chip chip-tap {sortDir === 'desc' ? 'chip-active' : 'chip-idle'}"
					aria-pressed={sortDir === 'desc'}
					onclick={() => ondir('desc')}
				>
					<span aria-hidden="true">↓</span> Descrescător
				</button>
			</div>
		{/if}
		<select
			class="importance-select"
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
{/snippet}

{#if inline}
	{@render controls()}
{:else}
	<button
		type="button"
		class="summary"
		aria-expanded={expanded}
		aria-controls={panelId}
		onclick={() => (expanded = !expanded)}
	>
		<span class="summary-title">Sortare</span>
		<span class="summary-value">{summary}</span>
		<span class={['summary-chevron', { open: expanded }]} aria-hidden="true">▾</span>
	</button>
	<div id={panelId} hidden={!expanded}>
		{@render controls()}
	</div>
{/if}

<style>
	.summary {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		width: 100%;
		min-height: 44px;
		margin-top: 0.75rem;
		padding: 0.4rem 0.75rem;
		background: var(--tg-secondary-bg);
		color: var(--tg-text);
		border: 1px solid var(--tg-separator);
		border-radius: 12px;
		font-size: 0.9rem;
		text-align: left;
		touch-action: manipulation;
	}

	.summary:hover {
		background: color-mix(in srgb, var(--tg-hint) 12%, var(--tg-secondary-bg));
	}

	.summary:focus-visible,
	.chip-tap:focus-visible,
	.importance-select:focus-visible {
		outline: 2px solid var(--tg-accent);
		outline-offset: 2px;
	}

	.summary-title {
		font-weight: 600;
		white-space: nowrap;
		flex-shrink: 0;
	}

	.summary-value {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--tg-hint);
		font-size: 0.85rem;
	}

	.summary-chevron {
		color: var(--tg-hint);
		font-size: 0.75rem;
		flex-shrink: 0;
		transition: transform 150ms ease;
	}

	.summary-chevron.open {
		transform: rotate(180deg);
	}

	.controls {
		display: flex;
		flex-direction: column;
		gap: 0.6rem;
		padding-top: 0.55rem;
	}

	/* Wrapping instead of a horizontal scroller: every option stays reachable
		by scrolling the page, and nothing hides off the right edge. */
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

	.importance-select {
		width: 100%;
		min-height: 44px;
		padding: 0.35rem 0.75rem;
		font-size: 0.9rem;
		border: 1px solid var(--tg-separator);
		border-radius: 10px;
		background-color: var(--tg-section-bg);
		color: var(--tg-text);
		touch-action: manipulation;
	}

	@media (prefers-reduced-motion: reduce) {
		.summary-chevron {
			transition: none;
		}
	}
</style>
