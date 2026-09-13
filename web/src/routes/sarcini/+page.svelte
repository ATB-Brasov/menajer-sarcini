<script lang="ts">
	import { api } from '$lib/api';
	import { invalidateAll } from '$app/navigation';
	import TaskCard from '$lib/components/TaskCard.svelte';

	let { data } = $props();

	let tasks = $derived(data.tasks);
	let me = $derived(data.volunteer);
	let error = $state<string | null>(null);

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

	const filtered = $derived.by(() => {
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
	});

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
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
		}
	};
	const finish = (id: number) => act(id, api.finishTask);
</script>

<h1 class="pt-2 pb-3 text-xl font-bold">Toate sarcinile</h1>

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

{#if error}
	<p class="text-danger">{error}</p>
{:else if filtered.length === 0}
	<p class="text-hint">{EMPTY_HINT[filter]}</p>
{:else}
	<ul class="flex flex-col gap-2">
		{#each filtered as task (task.id)}
			<TaskCard {task} meId={me?.id ?? null} onaccept={accept} onfinish={finish} onhand={hand} />
		{/each}
	</ul>
{/if}
