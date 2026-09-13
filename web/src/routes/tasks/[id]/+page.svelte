<script lang="ts">
	import { resolve } from '$app/paths';
	import { invalidateAll } from '$app/navigation';
	import { onMount } from 'svelte';
	import { api, STATUS_LABELS, volunteerName, isAdmin, formatDate } from '$lib/api';
	import { KIND_LABELS, URGENCY_LABELS, pointsBreakdown, type TaskListItem } from '$lib/types';
	import { haptic } from '$lib/telegram';

	let { data } = $props();

	// Task and roster come from the shared layout load (+layout.server.ts).
	let task = $derived(data.task);
	let names = $derived(new Map(data.volunteers.map((v) => [v.id, volunteerName(v)])));
	let me = $derived(data.volunteer);
	let error = $state<string | null>(null);
	let busy = $state(false);

	// All tasks, for the blocker picker (fetched client-side).
	let allTasks = $state<TaskListItem[]>([]);
	let blockerSel = $state('');
	onMount(async () => {
		try {
			allTasks = (await api.listTasks()).tasks;
		} catch {
			allTasks = [];
		}
	});

	function displayName(id: number | null): string {
		if (id === null) return '—';
		return names.get(id) ?? `#${id}`;
	}

	const isAssignee = $derived(me !== null && task?.assigneeIds.includes(me.id));
	const canCancel = $derived(
		task !== null && task.status === 'working' && me !== null && (isAdmin(me.role) || isAssignee)
	);
	const canEdit = $derived(me !== null && isAdmin(me.role));
	const isAssigneeOrAdmin = $derived(me !== null && (isAssignee || isAdmin(me.role)));

	async function act(fn: () => Promise<unknown>) {
		if (busy || !task) return;
		busy = true;
		error = null;
		try {
			await fn();
			haptic('success');
			await invalidateAll();
		} catch (e) {
			haptic('error');
			error = e instanceof Error ? e.message : String(e);
		} finally {
			busy = false;
		}
	}

	const claim = () => act(() => api.claimTask(task!.id));
	const raiseHand = () => act(() => api.raiseHand(task!.id));
	const finish = () => act(() => api.finishTask(task!.id));
	const cancel = () => act(() => api.cancelTask(task!.id));

	async function addNote() {
		if (!noteText.trim() || !task) return;
		await act(async () => {
			await api.addNote(task!.id, noteText.trim());
			noteText = '';
		});
	}

	let noteText = $state('');
	let subTitle = $state('');
	let subBusy = $state(false);
	let subError = $state<string | null>(null);

	async function addSubtask() {
		if (!task || !subTitle.trim() || subBusy) return;
		subBusy = true;
		subError = null;
		try {
			await api.createTask({ title: subTitle.trim(), parentId: task.id });
			subTitle = '';
			haptic('success');
			await invalidateAll();
		} catch (e) {
			haptic('error');
			subError = e instanceof Error ? e.message : String(e);
		} finally {
			subBusy = false;
		}
	}

	async function addBlocker() {
		if (!task || !blockerSel) return;
		const blockerId = Number(blockerSel);
		blockerSel = '';
		await act(() => api.addDependency(task!.id, blockerId));
	}

	const removeBlocker = (blockerId: number) => act(() => api.removeDependency(task!.id, blockerId));

	// Only open tasks can stand in as blockers.
	const blockerCandidates = $derived(
		task
			? allTasks.filter(
					(t) =>
						t.id !== task.id &&
						t.status !== 'finished' &&
						t.status !== 'canceled' &&
						!task.blockedBy.some((b) => b.id === t.id)
				)
			: []
	);
</script>

<a class="text-tg-link inline-block pb-1 no-underline" href={resolve('/')}>← înapoi</a>

{#if !task}
	<p>Sarcina nu există.</p>
{:else}
	{#if task.parentId}
		<p class="text-hint pb-1 text-xs">
			↳ sub-sarcină a <a class="text-tg-link" href={resolve(`/tasks/${task.parentId}`)}
				>#{task.parentId}</a
			>
		</p>
	{/if}
	<h1 class="pt-2 pb-1 text-xl font-bold">#{task.id} {task.title}</h1>

	<p class="pb-2 text-sm">
		<span
			class="badge {task.status === 'working'
				? 'badge-working'
				: task.status === 'finished'
					? 'badge-finished'
					: task.status === 'canceled'
						? 'badge-canceled'
						: ''}">{STATUS_LABELS[task.status]}</span
		>
		{#if task.urgency !== 'normal'}
			<span class="badge {task.urgency === 'high' ? 'badge-canceled' : ''}">
				{URGENCY_LABELS[task.urgency]}
			</span>
		{/if}
		{#if task.kind === 'event'}
			<span class="badge">{KIND_LABELS.event}</span>
		{/if}
		{#if task.projectId}
			<a class="text-tg-link text-sm no-underline" href={resolve(`/proiecte/${task.projectId}`)}>
				<span class="badge">📁 {task.projectTitle}</span>
			</a>
		{/if}
		<span class="text-hint">· {task.points} puncte</span>
		{#if canEdit}
			· <a class="text-tg-link text-sm no-underline" href={resolve(`/tasks/${task.id}/edit`)}
				>editează</a
			>
		{/if}
	</p>

	{#if task.blockedBy.length > 0}
		<p class="flex flex-wrap items-center gap-2 pb-2 text-sm">
			{#each task.blockedBy as blocker (blocker.id)}
				<span class="badge badge-canceled inline-flex items-center gap-1">
					blocată de
					<a class="text-tg-link" href={resolve(`/tasks/${blocker.id}`)}>#{blocker.id}</a>
					<button
						type="button"
						class="text-tg-danger ml-1 text-xs"
						title="Elimină dependența"
						disabled={busy}
						onclick={() => removeBlocker(blocker.id)}>×</button
					>
				</span>
			{/each}
		</p>
	{/if}

	{#if blockerCandidates.length > 0}
		<form
			class="mb-2 flex items-center gap-2"
			onsubmit={(e) => {
				e.preventDefault();
				addBlocker();
			}}
		>
			<select class="min-w-0 flex-1" bind:value={blockerSel}>
				<option value="">Blochează pe…</option>
				{#each blockerCandidates as t (t.id)}
					<option value={String(t.id)}>#{t.id} {t.title}</option>
				{/each}
			</select>
			<button type="submit" class="btn-small" disabled={busy || !blockerSel}>Adaugă</button>
		</form>
	{/if}

	{#if task.description}
		<p class="bg-tg-section mb-3 rounded-lg p-3 whitespace-pre-wrap">{task.description}</p>
	{/if}

	<dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 pb-3 text-sm">
		<dt class="text-hint">Responsabili</dt>
		<dd>
			{#if task.assigneeIds.length > 0}
				{task.assigneeIds.map(displayName).join(', ')}
				{#if task.neededAssignees !== null}({task.assigneeIds.length}/{task.neededAssignees}){/if}
			{:else}
				—
			{/if}
		</dd>
		{#if task.kind === 'event'}
			<dt class="text-hint">Începe</dt>
			<dd>{formatDate(task.startDate)}</dd>
		{:else if task.startDate}
			<dt class="text-hint">Start</dt>
			<dd>{formatDate(task.startDate)}</dd>
		{/if}
		<dt class="text-hint">Termen</dt>
		<dd>{formatDate(task.deadline)}</dd>
		<dt class="text-hint">Început</dt>
		<dd>{formatDate(task.startedAt)}</dd>
		<dt class="text-hint">Sfîrșit</dt>
		<dd>{formatDate(task.finishedAt)}</dd>
		<dt class="text-hint">Puncte</dt>
		<dd>{pointsBreakdown(task, task.finishedAt)}</dd>
		{#if task.tags.length > 0}
			<dt class="text-hint">Taguri</dt>
			<dd>{task.tags.join(', ')}</dd>
		{/if}
	</dl>

	{#if error}
		<p class="text-danger">{error}</p>
	{/if}

	{#if task.subtasks.length > 0}
		<h2 class="text-tg-hint pt-2 pb-2 text-base font-semibold">
			Sub-sarcini ({task.subtaskTotal - task.subtaskOpen}/{task.subtaskTotal})
		</h2>
		<ul class="pb-2">
			{#each task.subtasks as sub (sub.id)}
				<li class="border-tg-separator border-b py-2 last:border-b-0">
					<a class="text-tg-text no-underline" href={resolve(`/tasks/${sub.id}`)}>
						#{sub.id}
						{sub.title}
					</a>
					<span
						class="badge {sub.status === 'working'
							? 'badge-working'
							: sub.status === 'finished'
								? 'badge-finished'
								: sub.status === 'canceled'
									? 'badge-canceled'
									: ''} ml-2">{STATUS_LABELS[sub.status]}</span
					>
				</li>
			{/each}
		</ul>
	{:else}
		<h2 class="text-tg-hint pt-2 pb-1 text-base font-semibold">Sub-sarcini</h2>
	{/if}

	{#if canEdit}
		<form
			class="mb-4 flex gap-2"
			onsubmit={(e) => {
				e.preventDefault();
				addSubtask();
			}}
		>
			<input
				class="min-w-0 flex-1"
				type="text"
				placeholder="Titlul noii sub-sarcini…"
				bind:value={subTitle}
				maxlength={200}
			/>
			<button type="submit" class="btn-small" disabled={subBusy || !subTitle.trim()}>
				{subBusy ? '…' : 'Adaugă'}
			</button>
		</form>
		{#if subError}
			<p class="text-danger pb-2">{subError}</p>
		{/if}
	{/if}

	{#if task.status !== 'finished' && task.status !== 'canceled'}
		{#if !isAssignee && !canEdit && task.requiresApproval}
			<button class="my-2 w-full py-3" onclick={raiseHand} disabled={busy}>Mă ofer</button>
		{:else if !isAssignee}
			<button class="my-2 w-full py-3" onclick={claim} disabled={busy}>Acceptă sarcina</button>
		{/if}
		{#if isAssigneeOrAdmin}
			<button class="my-2 w-full py-3" onclick={finish} disabled={busy}>Terminată ✓</button>
		{/if}
		{#if canCancel}
			<button
				class="bg-tg-secondary text-tg-danger mb-4 w-full py-3"
				onclick={cancel}
				disabled={busy}
			>
				Anulează
			</button>
		{/if}
	{/if}

	<h2 class="text-tg-hint pt-2 pb-2 text-base font-semibold">Comentarii</h2>
	<form
		class="mb-4 flex gap-2"
		onsubmit={(e) => {
			e.preventDefault();
			addNote();
		}}
	>
		<input
			class="min-w-0 flex-1"
			type="text"
			placeholder="Adaugă un comentariu…"
			bind:value={noteText}
			maxlength={2000}
		/>
		<button type="submit" disabled={busy || !noteText.trim()}>Trimite</button>
	</form>

	{#if task.notes.length === 0}
		<p class="text-hint">Niciun comentariu.</p>
	{:else}
		<ul>
			{#each task.notes as note (note.id)}
				<li class="border-tg-separator border-b py-2 text-sm">
					<span class="text-hint">{note.authorId ? displayName(note.authorId) : 'anonim'}:</span>
					{note.text}
				</li>
			{/each}
		</ul>
	{/if}
{/if}
