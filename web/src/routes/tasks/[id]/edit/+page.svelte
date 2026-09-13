<script lang="ts">
	import { resolve } from '$app/paths';
	import { goto, invalidateAll } from '$app/navigation';
	import { onMount } from 'svelte';
	import { api, isAdmin } from '$lib/api';
	import {
		URGENCY_BASE,
		type ProjectSummary,
		type TaskKind,
		type TaskListItem,
		type TaskUrgency
	} from '$lib/types';
	import { haptic } from '$lib/telegram';

	let { data } = $props();

	let task = $derived(data.task);
	let me = $derived(data.volunteer);
	let busy = $state(false);
	let error = $state<string | null>(null);

	// datetime-local needs 'YYYY-MM-DDTHH:mm' in local time
	const toLocalInput = (iso: string | null) =>
		iso ? new Date(iso).toISOString().slice(0, 16) : '';
	const toIso = (value: string): string | null => (value ? new Date(value).toISOString() : null);

	let editTitle = $state('');
	let editDescription = $state('');
	let editKind = $state<TaskKind>('task');
	let editUrgency = $state<TaskUrgency>('normal');
	let editBonus = $state(0);
	let editStartDate = $state('');
	let editDeadline = $state('');
	let editNeeded = $state('');
	let editCurated = $state(false);
	let editTags = $state('');
	let editProjectId = $state('');
	let editParentId = $state('');

	let projects = $state<ProjectSummary[]>([]);
	let allTasks = $state<TaskListItem[]>([]);
	// Seed the fields once, when the task first arrives.
	let seeded = $state(false);
	$effect(() => {
		if (!seeded && task) {
			seeded = true;
			editTitle = task.title;
			editDescription = task.description ?? '';
			editKind = task.kind;
			editUrgency = task.urgency;
			editBonus = Math.max(0, task.points - URGENCY_BASE[task.urgency]);
			editStartDate = toLocalInput(task.startDate);
			editDeadline = toLocalInput(task.deadline);
			editNeeded = task.neededAssignees === null ? '' : String(task.neededAssignees);
			editCurated = task.requiresApproval;
			editTags = task.tags.join(', ');
			editProjectId = task.projectId !== null ? String(task.projectId) : '';
			editParentId = task.parentId !== null ? String(task.parentId) : '';
		}
	});

	onMount(async () => {
		try {
			projects = (await api.listProjects()).filter((p) => p.status === 'active');
		} catch {
			projects = [];
		}
		try {
			allTasks = (await api.listTasks()).tasks;
		} catch {
			allTasks = [];
		}
	});

	const canEdit = $derived(me !== null && isAdmin(me.role));

	const parentCandidates = $derived(
		allTasks.filter(
			(t) =>
				t.id !== task?.id &&
				t.parentId === null &&
				t.kind === 'task' &&
				t.status !== 'finished' &&
				t.status !== 'canceled'
		)
	);

	async function saveEdit() {
		if (!task || !editTitle.trim() || busy) return;
		busy = true;
		error = null;
		try {
			await api.updateTask(task.id, {
				title: editTitle.trim(),
				description: editDescription.trim() || null,
				kind: editKind,
				urgency: editUrgency,
				bonus: editBonus,
				startDate: toIso(editStartDate),
				deadline: toIso(editDeadline),
				neededAssignees: editNeeded ? Number(editNeeded) : null,
				requiresApproval: editCurated,
				tags: editTags
					.split(',')
					.map((t) => t.trim())
					.filter(Boolean),
				projectId: editProjectId ? Number(editProjectId) : null,
				parentId: editParentId ? Number(editParentId) : null
			});
			haptic('success');
			await invalidateAll();
			await goto(resolve(`/tasks/${task.id}`));
		} catch (e) {
			haptic('error');
			error = e instanceof Error ? e.message : String(e);
		} finally {
			busy = false;
		}
	}

	function back() {
		void goto(resolve(task ? `/tasks/${task.id}` : '/'));
	}
</script>

<a class="text-tg-link inline-block pb-1 no-underline" href={resolve('/')}>← înapoi</a>

{#if !task}
	<p>Sarcina nu există.</p>
{:else if !canEdit}
	<p class="text-hint">Doar administratorii pot edita sarcini.</p>
{:else}
	<h1 class="pt-2 pb-3 text-xl font-bold">Editează sarcina #{task.id}</h1>
	<form
		class="flex flex-col gap-3"
		onsubmit={(e) => {
			e.preventDefault();
			saveEdit();
		}}
	>
		<label class="text-hint flex flex-col gap-1 text-sm">
			Titlu
			<input class="text-base" type="text" bind:value={editTitle} maxlength={200} required />
		</label>
		<label class="text-hint flex flex-col gap-1 text-sm">
			Descriere
			<textarea class="text-base" bind:value={editDescription} rows={5} maxlength={4000}></textarea>
		</label>

		<div class="flex gap-2">
			<button
				type="button"
				class="chip flex-1 {editKind === 'task' ? 'chip-active' : ''}"
				onclick={() => (editKind = 'task')}
			>
				Sarcină
			</button>
			<button
				type="button"
				class="chip flex-1 {editKind === 'event' ? 'chip-active' : ''}"
				onclick={() => (editKind = 'event')}
			>
				Eveniment
			</button>
		</div>

		<div class="flex gap-2">
			{#each ['low', 'normal', 'high'] as u (u)}
				<button
					type="button"
					class="chip flex-1 {editUrgency === u ? 'chip-active' : ''}"
					onclick={() => (editUrgency = u as TaskUrgency)}
				>
					{u === 'low' ? 'Scăzută' : u === 'normal' ? 'Normală' : 'Urgentă'}
				</button>
			{/each}
		</div>

		<label class="text-hint flex flex-col gap-1 text-sm">
			{editKind === 'event' ? 'Începe (ora evenimentului)' : 'Start (opțional)'}
			<input class="text-base" type="datetime-local" bind:value={editStartDate} />
		</label>
		<label class="text-hint flex flex-col gap-1 text-sm">
			{editKind === 'event' ? 'Se termină' : 'Termen (opțional)'}
			<input class="text-base" type="datetime-local" bind:value={editDeadline} />
		</label>

		<label class="text-hint flex items-center justify-between gap-2 text-sm">
			Bonus (multiplu de 5)
			<input
				class="w-20 text-base"
				type="number"
				min={0}
				max={1000}
				step={5}
				bind:value={editBonus}
			/>
		</label>
		<label class="text-hint flex items-center justify-between gap-2 text-sm">
			Câți responsabili (gol = nelimitat)
			<input class="w-20 text-base" type="number" min={1} max={50} bind:value={editNeeded} />
		</label>
		<label class="flex items-center justify-between gap-2 text-sm">
			Aprobare administrator
			<input type="checkbox" bind:checked={editCurated} class="h-4 w-4" />
		</label>
		<label class="text-hint flex flex-col gap-1 text-sm">
			Taguri (separate prin virgulă)
			<input class="text-base" type="text" bind:value={editTags} maxlength={200} />
		</label>
		<label class="text-hint flex flex-col gap-1 text-sm">
			Proiect (opțional)
			<select class="text-base" bind:value={editProjectId}>
				<option value="">—</option>
				{#each projects as p (p.id)}
					<option value={String(p.id)}>{p.title}</option>
				{/each}
			</select>
		</label>
		{#if parentCandidates.length > 0}
			<label class="text-hint flex flex-col gap-1 text-sm">
				Sub-sarcină a (opțional)
				<select class="text-base" bind:value={editParentId}>
					<option value="">—</option>
					{#each parentCandidates as t (t.id)}
						<option value={String(t.id)}>#{t.id} {t.title}</option>
					{/each}
				</select>
			</label>
		{/if}

		<p class="text-hint text-xs">Valoare: {URGENCY_BASE[editUrgency] + (editBonus || 0)} puncte</p>
		{#if error}
			<p class="text-danger">{error}</p>
		{/if}
		<div class="flex gap-2">
			<button type="button" class="flex-1 bg-tg-secondary text-tg-danger" onclick={back}>
				Renunță
			</button>
			<button type="submit" class="flex-1" disabled={busy || !editTitle.trim()}>
				{busy ? 'Se salvează…' : 'Salvează'}
			</button>
		</div>
	</form>
{/if}
