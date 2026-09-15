<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { api, STATUS_LABELS } from '$lib/api';
	import { TRASH_RETENTION_LABEL, formatDateTime, trashPurgesAt } from '$lib/types';

	let { data } = $props();

	let items = $derived(data.items);
	let error = $state<string | null>(null);
	let purgeId = $state<number | null>(null);

	async function act(fn: () => Promise<unknown>) {
		error = null;
		try {
			await fn();
			purgeId = null;
			await invalidateAll();
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
		}
	}

	const restore = (id: number) => act(() => api.restoreTask(id));
	const purge = () => {
		if (purgeId === null) return;
		act(() => api.purgeTask(purgeId!));
	};
</script>

<h1 class="pt-2 pb-1 text-xl font-bold">Coș de gunoi</h1>
<p class="text-hint pb-3 text-[13px]">
	Sarcinile șterse stau aici {TRASH_RETENTION_LABEL.toLowerCase()}, apoi se pierd definitiv. Le poți
	restaura oricând până atunci.
</p>

{#if error}
	<p class="text-danger pb-2">{error}</p>
{/if}

{#if items.length === 0}
	<p class="text-hint">Coșul e gol.</p>
{:else}
	<ul class="flex flex-col gap-2">
		{#each items as task (task.id)}
			<li class="bg-tg-secondary rounded-[10px] p-3">
				<div class="flex items-center justify-between gap-2">
					<span class="min-w-0 flex-1 truncate">#{task.id} {task.title}</span>
					<span class="meta shrink-0">{STATUS_LABELS[task.status]}</span>
				</div>
				<p class="text-hint pt-1 text-xs">
					ștearsă la {formatDateTime(task.deletedAt)} · ștergere permanentă la
					{formatDateTime(task.deletedAt ? trashPurgesAt(task.deletedAt) : null)}
				</p>
				<div class="mt-2 flex gap-2">
					<button class="btn-small flex-1" onclick={() => restore(task.id)}>Restaurează</button>
					<button
						class="text-tg-danger btn-small flex-1"
						onclick={() => (purgeId = purgeId === task.id ? null : task.id)}
					>
						Șterge definitiv
					</button>
				</div>
				{#if purgeId === task.id}
					<div class="mt-2">
						<p class="text-danger mb-2 text-[13px]">
							Ștergerea e permanentă: sarcină, comentarii, asignări și istoricul de puncte.
						</p>
						<div class="flex gap-2">
							<button class="flex-1 py-2" onclick={purge}>Da, șterge definitiv</button>
							<button class="btn-secondary flex-1 py-2" onclick={() => (purgeId = null)}>Nu</button>
						</div>
					</div>
				{/if}
			</li>
		{/each}
	</ul>
{/if}
