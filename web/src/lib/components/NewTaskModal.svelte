<script lang="ts">
	import { onMount } from 'svelte';
	import { api } from '$lib/api';
	import { haptic } from '$lib/telegram';
	import {
		URGENCY_BASE,
		type ProjectSummary,
		type TaskKind,
		type TaskListItem,
		type TaskUrgency
	} from '$lib/types';

	let { onclose, oncreated }: { onclose: () => void; oncreated: () => Promise<void> } = $props();

	let title = $state('');
	let description = $state('');
	let kind = $state<TaskKind>('task');
	let urgency = $state<TaskUrgency>('normal');
	let bonus = $state(0);
	let startDate = $state('');
	let deadline = $state('');
	let needsCount = $state('');
	let curated = $state(false);
	let tags = $state('');
	let creating = $state(false);
	let error = $state<string | null>(null);
	let titleInput = $state<HTMLInputElement | null>(null);

	let projects = $state<ProjectSummary[]>([]);
	let tasks = $state<TaskListItem[]>([]);
	let projectSel = $state('');
	let parentSel = $state('');

	onMount(async () => {
		try {
			projects = (await api.listProjects()).filter((p) => p.status === 'active');
		} catch {
			projects = [];
		}
		try {
			tasks = (await api.listTasks()).tasks;
		} catch {
			tasks = [];
		}
	});

	// Parents must be open root tasks (events can't host deliverables).
	const parentCandidates = $derived(
		tasks.filter(
			(t) =>
				t.parentId === null &&
				t.kind === 'task' &&
				t.status !== 'finished' &&
				t.status !== 'canceled'
		)
	);

	$effect(() => {
		titleInput?.focus();
	});

	// ISO conversion: datetime-local gives local time without a zone.
	const toIso = (value: string): string | null => (value ? new Date(value).toISOString() : null);

	async function submit() {
		if (!title.trim() || creating) return;
		creating = true;
		error = null;
		try {
			await api.createTask({
				title: title.trim(),
				description: description.trim() || undefined,
				kind,
				urgency,
				bonus,
				startDate: toIso(startDate),
				deadline: toIso(deadline),
				neededAssignees: needsCount ? Number(needsCount) : null,
				requiresApproval: curated,
				tags: tags
					.split(',')
					.map((t) => t.trim())
					.filter(Boolean),
				projectId: projectSel ? Number(projectSel) : null,
				parentId: parentSel ? Number(parentSel) : null
			});
			haptic('success');
			await oncreated();
			onclose();
		} catch (e) {
			haptic('error');
			error = e instanceof Error ? e.message : String(e);
		} finally {
			creating = false;
		}
	}

	function onkeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') onclose();
	}
</script>

<svelte:window {onkeydown} />

<div class="fixed inset-0 z-50 flex items-end justify-center">
	<button
		type="button"
		class="absolute inset-0 h-full w-full cursor-default rounded-none border-0 bg-black/50 p-0"
		aria-label="Închide"
		onclick={onclose}
	></button>
	<div
		class="bg-tg-section relative max-h-[90vh] w-full max-w-md overflow-y-auto rounded-t-2xl p-4 pb-8"
	>
		<div class="bg-tg-separator mx-auto mb-3 h-1 w-10 rounded-full"></div>
		<h2 class="mb-3 text-lg font-bold">Sarcină nouă</h2>
		<form
			class="flex flex-col gap-3"
			onsubmit={(e) => {
				e.preventDefault();
				submit();
			}}
		>
			<input
				bind:this={titleInput}
				bind:value={title}
				type="text"
				placeholder="Titlu…"
				maxlength={200}
			/>
			<textarea
				bind:value={description}
				placeholder="Descriere (opțional)…"
				rows={3}
				maxlength={2000}></textarea>

			<div class="flex gap-2">
				<button
					type="button"
					class="chip flex-1 {kind === 'task' ? 'chip-active' : ''}"
					onclick={() => (kind = 'task')}
				>
					Sarcină
				</button>
				<button
					type="button"
					class="chip flex-1 {kind === 'event' ? 'chip-active' : ''}"
					onclick={() => (kind = 'event')}
				>
					Eveniment
				</button>
			</div>

			<div class="flex gap-2">
				{#each ['low', 'normal', 'high'] as u (u)}
					<button
						type="button"
						class="chip flex-1 {urgency === u ? 'chip-active' : ''}"
						onclick={() => (urgency = u as TaskUrgency)}
					>
						{u === 'low' ? 'Scăzută' : u === 'normal' ? 'Normală' : 'Urgentă'}
					</button>
				{/each}
			</div>

			<label class="text-hint flex flex-col gap-1 text-sm">
				{kind === 'event' ? 'Începe (ora evenimentului)' : 'Start (opțional)'}
				<input type="datetime-local" bind:value={startDate} />
			</label>
			<label class="text-hint flex flex-col gap-1 text-sm">
				{kind === 'event' ? 'Se termină' : 'Termen (opțional)'}
				<input type="datetime-local" bind:value={deadline} />
			</label>

			<label class="text-hint flex items-center justify-between gap-2 text-sm">
				Bonus (multiplu de 5)
				<input class="w-20" type="number" min={0} max={1000} step={5} bind:value={bonus} />
			</label>
			<label class="text-hint flex items-center justify-between gap-2 text-sm">
				Câți responsabili (gol = nelimitat)
				<input class="w-20" type="number" min={1} max={50} bind:value={needsCount} />
			</label>
			<label class="flex items-center justify-between gap-2 text-sm">
				Aprobare administrator
				<input type="checkbox" bind:checked={curated} class="h-4 w-4" />
			</label>
			<label class="text-hint flex flex-col gap-1 text-sm">
				Taguri (separate prin virgulă)
				<input type="text" bind:value={tags} maxlength={200} placeholder="ex: pr, afiș" />
			</label>
			<label class="text-hint flex flex-col gap-1 text-sm">
				Proiect (opțional)
				<select class="text-base" bind:value={projectSel}>
					<option value="">—</option>
					{#each projects as p (p.id)}
						<option value={String(p.id)}>{p.title}</option>
					{/each}
				</select>
			</label>
			{#if parentCandidates.length > 0}
				<label class="text-hint flex flex-col gap-1 text-sm">
					Sub-sarcină a (opțional)
					<select class="text-base" bind:value={parentSel}>
						<option value="">—</option>
						{#each parentCandidates as t (t.id)}
							<option value={String(t.id)}>#{t.id} {t.title}</option>
						{/each}
					</select>
				</label>
			{/if}

			<p class="text-hint text-xs">
				Valoare: {URGENCY_BASE[urgency] + (bonus || 0)} puncte
			</p>
			{#if error}
				<p class="text-danger">{error}</p>
			{/if}
			<div class="flex gap-2">
				<button type="button" class="btn-secondary flex-1" onclick={onclose}>Anulează</button>
				<button type="submit" class="flex-1" disabled={creating || !title.trim()}>
					{creating ? 'Se adaugă…' : 'Adaugă'}
				</button>
			</div>
		</form>
	</div>
</div>
