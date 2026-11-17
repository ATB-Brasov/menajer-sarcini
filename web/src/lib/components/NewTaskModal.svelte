<script lang="ts">
	import { onMount } from 'svelte';
	import { api } from '$lib/api';
	import { haptic } from '$lib/telegram';
	import {
		IMPORTANCE_BASE,
		IMPORTANCE_LABELS,
		type ProjectSummary,
		type TaskImportance,
		type TaskKind,
		type TaskListItem
	} from '$lib/types';

	let { onclose, oncreated }: { onclose: () => void; oncreated: () => Promise<void> } = $props();

	let title = $state('');
	let description = $state('');
	let kind = $state<TaskKind>('task');
	let importance = $state<TaskImportance>('normal');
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
	let departments = $state<{ id: number; name: string }[]>([]);
	let projectSel = $state('');
	let parentSel = $state('');
	// Department root (§5): '' = global/project flow, else the chosen dept.
	let deptSel = $state('');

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
		try {
			departments = await api.listDepartments();
		} catch {
			departments = [];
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
				importance,
				bonus,
				startDate: toIso(startDate),
				deadline: toIso(deadline),
				neededAssignees: needsCount ? Number(needsCount) : null,
				requiresApproval: curated,
				tags: tags
					.split(',')
					.map((t) => t.trim())
					.filter(Boolean),
				projectId: deptSel ? null : projectSel ? Number(projectSel) : null,
				parentId: deptSel ? null : parentSel ? Number(parentSel) : null,
				// one root only: the department picker overrides project/parent
				...(deptSel ? { departmentId: Number(deptSel) } : {})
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
		<!-- Kind tabs first: everything below (labels, fields) depends on it. -->
		<!-- Scoped styles because the global `button` rule paints every button
			blue and strips borders — utilities can't win against it. -->
		<div class="border-tg-separator -mx-4 mb-3 flex border-b px-4">
			<button
				type="button"
				class="tab {kind === 'task' ? 'active' : ''}"
				onclick={() => (kind = 'task')}
			>
				Sarcină
			</button>
			<button
				type="button"
				class="tab {kind === 'event' ? 'active' : ''}"
				onclick={() => (kind = 'event')}
			>
				Eveniment
			</button>
		</div>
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

			<label class="text-hint flex flex-col gap-1 text-sm">
				Importanță
				<select bind:value={importance}>
					<option value="recommended">{IMPORTANCE_LABELS.recommended}</option>
					<option value="normal">{IMPORTANCE_LABELS.normal}</option>
					<option value="priority">{IMPORTANCE_LABELS.priority}</option>
					<option value="urgent">{IMPORTANCE_LABELS.urgent}</option>
				</select>
			</label>

			<label class="text-hint flex flex-col gap-1 text-sm">
				{kind === 'event' ? 'Începe (ora evenimentului)' : 'Start (opțional)'}
				<input type="datetime-local" bind:value={startDate} />
			</label>
			<label class="text-hint flex flex-col gap-1 text-sm">
				{kind === 'event' ? 'Se termină' : 'Termen (opțional)'}
				<input type="datetime-local" bind:value={deadline} />
			</label>

			<label class="text-hint flex items-center justify-between gap-2 text-sm">
				Bonus (puncte)
				<input class="w-20" type="number" min={0} max={1000} step={1} bind:value={bonus} />
			</label>
			<label class="text-hint flex items-center justify-between gap-2 text-sm">
				Nr. participanți (gol = nelimitat)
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
				Nivel (rădăcină)
				<select class="text-base" bind:value={deptSel}>
					<option value="">Global (sau alege proiectul mai jos)</option>
					{#each departments as d (d.id)}
						<option value={String(d.id)}>Departament: {d.name}</option>
					{/each}
				</select>
			</label>
			<label class="text-hint flex flex-col gap-1 text-sm">
				Proiect (opțional)
				<select class="text-base" bind:value={projectSel} disabled={deptSel !== ''}>
					<option value="">—</option>
					{#each projects as p (p.id)}
						<option value={String(p.id)}>{p.title}</option>
					{/each}
				</select>
			</label>
			{#if parentCandidates.length > 0 && deptSel === ''}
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
				Valoare: {IMPORTANCE_BASE[importance] + (bonus || 0)} puncte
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

<style>
	/* Underlined tabs: transparent background, active one gets the button
		color as text and a full-width bottom border. */
	.tab {
		background: transparent;
		color: var(--tg-hint);
		border: none;
		border-bottom: 2px solid transparent;
		border-radius: 0;
		padding: 0.6rem 1.1rem;
		margin-bottom: -1px;
		font-size: 0.875rem;
		font-weight: 500;
		cursor: pointer;
	}

	.tab.active {
		color: var(--tg-button);
		border-bottom-color: var(--tg-button);
	}
</style>
