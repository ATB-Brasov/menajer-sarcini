<script lang="ts">
	import { resolve } from '$app/paths';
	import { goto, invalidateAll } from '$app/navigation';
	import { onMount, tick } from 'svelte';
	import { api, STATUS_LABELS, volunteerName, isAdmin, type Department } from '$lib/api';
	import {
		KIND_LABELS,
		TRASH_RETENTION_LABEL,
		IMPORTANCE_LABELS,
		formatDateTime,
		pointsBreakdown,
		type ProjectSummary,
		type TaskListItem,
		type TaskRootKind
	} from '$lib/types';
	import { haptic } from '$lib/telegram';

	let { data } = $props();

	// Task and roster come from the shared layout load (+layout.server.ts).
	let task = $derived(data.task);
	let names = $derived(new Map(data.volunteers.map((v) => [v.id, volunteerName(v)])));
	let me = $derived(data.volunteer);
	let error = $state<string | null>(null);
	let busy = $state(false);
	let confirmingFinish = $state(false);
	let confirmingCancel = $state(false);
	let confirmingUncancel = $state(false);
	let confirmingRefuse = $state(false);
	let confirmingDelete = $state(false);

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
	const canRefuse = $derived(
		isAssignee && task !== null && task.status !== 'finished' && task.status !== 'canceled'
	);
	const canCancel = $derived(
		task !== null && task.status === 'working' && me !== null && (isAdmin(me.role) || isAssignee)
	);
	const canUncancel = $derived(
		task !== null && task.status === 'canceled' && me !== null && isAdmin(me.role)
	);
	const canEdit = $derived(me !== null && isAdmin(me.role));
	const isAssigneeOrAdmin = $derived(me !== null && (isAssignee || isAdmin(me.role)));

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

	// The "···" menu holds the secondary actions: edit (admin), blocking,
	// subtask creation and suggesting — declared with the suggestion helpers.

	// An admin can force-finish a task nobody has claimed yet. That's a valid
	// override, but it's not the primary path, so it shouldn't compete visually
	// with "Acceptă sarcina".
	const finishIsOverride = $derived(canEdit && !isAssignee);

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
	const finish = () => {
		if (!confirmingFinish) {
			confirmingFinish = true;
			confirmingCancel = false;
			confirmingUncancel = false;
			confirmingRefuse = false;
			confirmingDelete = false;
			return;
		}
		confirmingFinish = false;
		act(() => api.finishTask(task!.id));
	};
	const cancel = () => {
		if (!confirmingCancel) {
			confirmingCancel = true;
			confirmingFinish = false;
			confirmingUncancel = false;
			confirmingRefuse = false;
			confirmingDelete = false;
			return;
		}
		confirmingCancel = false;
		act(() => api.cancelTask(task!.id));
	};
	const uncancel = () => {
		if (!confirmingUncancel) {
			confirmingUncancel = true;
			confirmingFinish = false;
			confirmingCancel = false;
			confirmingRefuse = false;
			confirmingDelete = false;
			return;
		}
		confirmingUncancel = false;
		act(() => api.uncancelTask(task!.id));
	};
	const refuse = () => {
		if (!confirmingRefuse) {
			confirmingRefuse = true;
			confirmingFinish = false;
			confirmingCancel = false;
			confirmingUncancel = false;
			confirmingDelete = false;
			return;
		}
		confirmingRefuse = false;
		act(() => api.refuseTask(task!.id));
	};

	// Deleting moves the task to the trash; the task page no longer exists
	// afterwards, so we navigate home instead of invalidating in place.
	const del = async () => {
		if (!confirmingDelete) {
			confirmingDelete = true;
			confirmingFinish = false;
			confirmingCancel = false;
			confirmingUncancel = false;
			confirmingRefuse = false;
			return;
		}
		confirmingDelete = false;
		if (busy || !task) return;
		busy = true;
		error = null;
		try {
			await api.deleteTask(task.id);
			haptic('success');
			await goto(resolve('/'));
		} catch (e) {
			haptic('error');
			error = e instanceof Error ? e.message : String(e);
		} finally {
			busy = false;
		}
	};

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
		await act(async () => {
			await api.addDependency(task.id, blockerId);
			showBlockerPicker = false;
		});
	}

	const removeBlocker = (blockerId: number) => act(() => api.removeDependency(task!.id, blockerId));

	// --- overflow menu + relations panel state ----------------
	let menuOpen = $state(false);
	let menuEl = $state<HTMLDetailsElement | null>(null);
	let subsOpen = $state(false);
	let subsBootstrapped = $state(false);
	let showBlockerPicker = $state(false);
	let subFormOpen = $state(false);
	let subInput = $state<HTMLInputElement | null>(null);
	let blockerSelect = $state<HTMLSelectElement | null>(null);

	// Open the panel by default when it has content. Runs once per mount
	// (navigation recreates the component).
	$effect(() => {
		if (!subsBootstrapped && task) {
			subsBootstrapped = true;
			if (task.subtasks.length > 0 || task.blockedBy.length > 0) subsOpen = true;
		}
	});

	async function openBlockerPicker() {
		menuOpen = false;
		showBlockerPicker = true;
		subsOpen = true;
		await tick();
		blockerSelect?.focus();
	}

	async function openSubtaskForm() {
		menuOpen = false;
		subFormOpen = true;
		subsOpen = true;
		await tick();
		subInput?.focus();
	}

	// The relations panel (subtasks + blockers) only exists when there's
	// something to see, or an admin is adding the first entry from the menu.
	const showRelations = $derived(
		task
			? task.subtaskTotal > 0 || task.blockedBy.length > 0 || showBlockerPicker || subFormOpen
			: false
	);

	// The people roster (responsibles for tasks, participants for events) as
	// its own collapsible section, like the chat-member rosters — pills would
	// cram the page once several people are involved.
	let peopleOpen = $state(true);
	let peopleBootstrapped = $state(false);
	$effect(() => {
		if (!peopleBootstrapped && task) {
			peopleBootstrapped = true;
			// Start collapsed when nobody has joined yet.
			peopleOpen = task.assigneeIds.length > 0;
		}
	});
	const peopleTitle = $derived(task?.kind === 'event' ? 'Participanți' : 'Responsabili');

	const overdue = $derived(
		task?.deadline != null &&
			task.status !== 'finished' &&
			task.status !== 'canceled' &&
			new Date(task.deadline).getTime() < Date.now()
	);

	// --- suggestion flow (§5.1) ---
	let showSuggestPicker = $state(false);
	let suggestSel = $state('');
	let deptOpts = $state<Department[]>([]);
	let projOpts = $state<ProjectSummary[]>([]);

	/** Suggesters are owner/administrators; only unpublished-flow states. */
	const canSuggest = $derived(
		me !== null &&
			isAdmin(me.role) &&
			task !== null &&
			task.suggestion === null &&
			(task.status === 'idle' || task.status === 'stale')
	);

	/* Visibility (D9) only lets the suggester and the receivers load this
	 * page — so everyone but the suggester is a decision-side viewer. */
	const canDecide = $derived(
		task?.suggestion?.status === 'pending' && me !== null && task.suggestion.suggestedBy !== me.id
	);

	// --- shared tasks (§5.2) ---
	let showSharePicker = $state(false);
	let shareSel = $state('');

	/** Sharing is an act of the owning department (owner or its admins). */
	const canShare = $derived(
		me !== null && isAdmin(me.role) && task !== null && task.rootKind === 'department'
	);

	async function openSharePicker() {
		menuOpen = false;
		showSharePicker = true;
		if (deptOpts.length === 0) {
			try {
				deptOpts = await api.listDepartments();
			} catch {
				/* empty picker explains itself */
			}
		}
		await tick();
	}

	async function sendShare() {
		if (!task || !shareSel || busy) return;
		busy = true;
		error = null;
		try {
			await api.shareTask(task.id, Number(shareSel));
			haptic('success');
			showSharePicker = false;
			shareSel = '';
			await invalidateAll();
		} catch (e) {
			haptic('error');
			error = e instanceof Error ? e.message : String(e);
		} finally {
			busy = false;
		}
	}

	async function revokeShare(departmentId: number) {
		if (busy) return;
		busy = true;
		error = null;
		try {
			await api.revokeShare(task!.id, departmentId);
			haptic('success');
			await invalidateAll();
		} catch (e) {
			haptic('error');
			error = e instanceof Error ? e.message : String(e);
		} finally {
			busy = false;
		}
	}

	// declared last: folds in canSuggest + canShare above
	const showMenu = $derived(
		Boolean(task) && (canEdit || canSuggest || canShare || blockerCandidates.length > 0)
	);

	async function openSuggestPicker() {
		menuOpen = false;
		showSuggestPicker = true;
		if (deptOpts.length === 0 && projOpts.length === 0) {
			try {
				const [d, p] = await Promise.all([api.listDepartments(), api.listProjects()]);
				deptOpts = d;
				projOpts = p.filter((x) => x.status === 'active');
			} catch {
				/* picker still renders; empty lists explain themselves */
			}
		}
		await tick();
	}

	async function sendSuggestion() {
		if (!task || !suggestSel || busy) return;
		const [kind, idStr] = suggestSel.split(':') as [TaskRootKind, string];
		busy = true;
		error = null;
		try {
			await api.suggestTask(task.id, kind, Number(idStr));
			haptic('success');
			showSuggestPicker = false;
			suggestSel = '';
			await invalidateAll();
		} catch (e) {
			haptic('error');
			error = e instanceof Error ? e.message : String(e);
		} finally {
			busy = false;
		}
	}

	async function decide(accept: boolean) {
		if (!task || busy) return;
		busy = true;
		error = null;
		try {
			await api.decideSuggestion(task.id, accept);
			haptic(accept ? 'success' : 'warning');
			await invalidateAll();
		} catch (e) {
			haptic('error');
			error = e instanceof Error ? e.message : String(e);
		} finally {
			busy = false;
		}
	}

	const menuItem =
		'border-tg-separator bg-tg-section text-tg-text block w-full cursor-pointer border-b px-3.5 py-2.5 text-left text-[13px] no-underline last:border-b-0';
</script>

<svelte:window
	onclick={(e) => {
		if (menuOpen && e.target instanceof Node && menuEl && !menuEl.contains(e.target))
			menuOpen = false;
	}}
/>

<div class="flex items-start justify-between">
	<a class="text-tg-link inline-block pb-1 no-underline" href={resolve('/')}>← înapoi</a>
	{#if task && showMenu}
		<details bind:open={menuOpen} bind:this={menuEl} class="relative">
			<summary
				class="text-tg-hint flex cursor-pointer list-none items-center p-1.5 [&::-webkit-details-marker]:hidden"
			>
				<svg viewBox="0 0 24 24" fill="currentColor" class="h-5 w-5" aria-hidden="true">
					<circle cx="5" cy="12" r="1.6" />
					<circle cx="12" cy="12" r="1.6" />
					<circle cx="19" cy="12" r="1.6" />
				</svg>
			</summary>
			<div
				class="border-tg-separator bg-tg-section absolute top-9 right-0 z-20 w-52 overflow-hidden rounded-[10px] border"
			>
				{#if canEdit}
					<a class={menuItem} href={resolve(`/tasks/${task.id}/edit`)}>Editează sarcina</a>
				{/if}
				{#if canSuggest}
					<button class={menuItem} onclick={openSuggestPicker}>Sugerează către…</button>
				{/if}
				{#if canShare}
					<button class={menuItem} onclick={openSharePicker}>Partajează cu…</button>
				{/if}
				{#if blockerCandidates.length > 0}
					<button class={menuItem} onclick={openBlockerPicker}>Blochează pe…</button>
				{/if}
				{#if canEdit}
					<button class={menuItem} onclick={openSubtaskForm}>Adaugă sub-sarcină</button>
					<button
						class="{menuItem} text-tg-danger"
						onclick={() => {
							menuOpen = false;
							confirmingDelete = true;
						}}
					>
						Șterge sarcina…
					</button>
				{/if}
			</div>
		</details>
	{/if}
</div>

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
	<h1 class="pt-1 pb-2 text-xl font-semibold">#{task.id} {task.title}</h1>

	<div class="flex flex-wrap items-center gap-1.5">
		<span
			class="badge {task.status === 'working'
				? 'badge-working'
				: task.status === 'finished'
					? 'badge-finished'
					: task.status === 'canceled' || task.status === 'stale'
						? 'badge-canceled'
						: ''}">{STATUS_LABELS[task.status]}</span
		>
		{#if task.importance !== 'normal'}
			<span class="meta {task.importance === 'urgent' ? 'meta-danger' : ''}">
				{IMPORTANCE_LABELS[task.importance]}
			</span>
		{/if}
		{#if task.kind === 'event'}
			<span class="meta">{KIND_LABELS.event}</span>
		{/if}
		{#if task.projectId}
			<a class="no-underline" href={resolve(`/proiecte/${task.projectId}`)}>
				<span class="meta">
					<svg
						class="h-3.5 w-3.5 shrink-0"
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						stroke-width="1.5"
						stroke-linecap="round"
						stroke-linejoin="round"
						aria-hidden="true"
					>
						<path
							d="M2.25 12.75V12A2.25 2.25 0 014.5 9.75h15A2.25 2.25 0 0121.75 12v.75m-8.69-6.44l-2.12-2.12a1.5 1.5 0 00-1.061-.44H4.5A2.25 2.25 0 002.25 6v12a2.25 2.25 0 002.25 2.25h15A2.25 2.25 0 0021.75 18V9a2.25 2.25 0 00-2.25-2.25h-5.379a1.5 1.5 0 01-1.06-.44z"
						/>
					</svg>
					{task.projectTitle}
				</span>
			</a>
		{/if}
		<span class="meta" title={pointsBreakdown(task, task.finishedAt)}>{task.points} puncte</span>
		{#if task.startDate}
			<span class="meta">
				<svg
					class="h-3.5 w-3.5 shrink-0"
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					stroke-width="1.5"
					stroke-linecap="round"
					stroke-linejoin="round"
					aria-hidden="true"
				>
					<path
						d="M6.75 3v2.25M17.25 3v2.25M3 18.75V7.5a2.25 2.25 0 012.25-2.25h13.5A2.25 2.25 0 0121 7.5v11.25m-18 0A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75m-18 0v-7.5A2.25 2.25 0 015.25 9h13.5A2.25 2.25 0 0121 11.25v7.5"
					/>
				</svg>
				{formatDateTime(task.startDate)}
			</span>
		{/if}
		{#if task.deadline}
			<span class="meta {overdue ? 'meta-danger' : ''}">
				<svg
					class="h-3.5 w-3.5 shrink-0"
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					stroke-width="1.5"
					stroke-linecap="round"
					stroke-linejoin="round"
					aria-hidden="true"
				>
					<path d="M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z" />
				</svg>
				{formatDateTime(task.deadline)}
			</span>
		{/if}
		{#if task.finishedAt}
			<span class="meta">
				<svg
					class="h-3.5 w-3.5 shrink-0"
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					stroke-width="1.5"
					stroke-linecap="round"
					stroke-linejoin="round"
					aria-hidden="true"
				>
					<path d="M4.5 12.75l6 6 9-13.5" />
				</svg>
				{formatDateTime(task.finishedAt)}
			</span>
		{/if}
	</div>

	{#if task.tags.length > 0}
		<div class="flex flex-wrap gap-1.5 pt-2">
			{#each task.tags as tag (tag)}
				<span class="tag">{tag}</span>
			{/each}
		</div>
	{/if}

	{#if task.description}
		<p class="bg-tg-secondary mt-3 mb-3 rounded-[10px] p-3 whitespace-pre-wrap">
			{task.description}
		</p>
	{/if}

	<!--
		People (responsibles for tasks, participants for events) live in their
		own collapsible section, like the chat-member rosters — pills would
		cram the page once several people are involved.
	-->
	{#if task.assigneeIds.length > 0 || task.neededAssignees !== null}
		<details class="panel mb-4" bind:open={peopleOpen}>
			<summary class="panel-summary">
				<span>{peopleTitle}</span>
				{#if task.neededAssignees !== null}
					<span class="meta">{task.assigneeIds.length}/{task.neededAssignees}</span>
				{:else if task.assigneeIds.length > 0}
					<span class="meta">{task.assigneeIds.length}</span>
				{/if}
			</summary>
			<ul class="pt-3">
				{#each task.assigneeIds as id (id)}
					<li class="py-0.5 text-sm">{displayName(id)}</li>
				{:else}
					<li class="text-hint text-sm">
						Nimeni încă{task.neededAssignees !== null
							? ` · ${task.neededAssignees} locuri disponibile`
							: ''}
					</li>
				{/each}
			</ul>
		</details>
	{/if}

	<!-- Suggestion flow (§5.1): the task is hidden from all lists while the
		receiver decides; only suggester + receivers can even load this page. -->
	{#if task.suggestion}
		<div class="bg-tg-secondary mb-4 rounded-[10px] p-3 text-sm">
			{#if task.suggestion.status === 'pending'}
				<p>
					Sugestie de transfer către
					<strong>«{task.suggestion.targetName ?? `#${task.suggestion.targetId}`}»</strong>
					<span class="text-hint">
						· {task.suggestion.targetKind === 'department' ? 'departament' : 'proiect'}
					</span>
				</p>
				{#if me && task.suggestion.suggestedBy === me.id}
					<p class="text-hint pt-1 text-xs">
						În așteptarea deciziei destinatarului — sarcina e ascunsă din liste până atunci.
					</p>
				{:else if canDecide}
					<div class="flex gap-2 pt-2">
						<button class="btn-small flex-1" disabled={busy} onclick={() => decide(true)}>
							Acceptă
						</button>
						<button
							class="btn-small bg-tg-secondary text-tg-danger flex-1"
							disabled={busy}
							onclick={() => decide(false)}>Respinge</button
						>
					</div>
				{/if}
			{:else}
				<p>
					<strong>Sugestie respinsă</strong> către «{task.suggestion.targetName ??
						`#${task.suggestion.targetId}`}» — editează și sugerează din nou, sau șterge sarcina.
				</p>
			{/if}
		</div>
	{/if}

	{#if showSuggestPicker}
		<div class="bg-tg-secondary mb-4 rounded-[10px] p-3">
			<p class="text-hint pb-2 text-xs">
				Sarcina devine vizibilă în destinație doar după ce primitorul acceptă; până atunci o văd
				doar tu și el.
			</p>
			<div class="flex gap-2">
				<select class="min-w-0 flex-1" bind:value={suggestSel}>
					<option value="">Alege destinația…</option>
					{#each deptOpts as d (d.id)}
						<option value="department:{d.id}">Departament: {d.name}</option>
					{/each}
					{#each projOpts as p (p.id)}
						<option value="project:{p.id}">Proiect: {p.title}</option>
					{/each}
					{#if deptOpts.length === 0 && projOpts.length === 0}
						<option value="">(niciun departament/proiect disponibil)</option>
					{/if}
				</select>
				<button class="btn-small" disabled={busy || !suggestSel} onclick={sendSuggestion}>
					Trimite sugestia
				</button>
				<button
					type="button"
					class="btn-small btn-secondary"
					onclick={() => (showSuggestPicker = false)}>Renunță</button
				>
			</div>
		</div>
	{/if}

	<!-- §5.2: active read-only shares, revocable by the owning department -->
	{#if task.shares.length > 0}
		<div class="bg-tg-secondary mb-4 rounded-[10px] p-3 text-sm">
			{#each task.shares as s (s.departmentId)}
				<div class="flex items-center justify-between gap-2 py-0.5">
					<span>
						Partajat cu <strong>«{s.departmentName ?? `#${s.departmentId}`}»</strong>
						<span class="text-hint text-xs">· doar citire</span>
					</span>
					{#if canShare}
						<button
							type="button"
							class="text-tg-danger bg-transparent p-0 text-base leading-none"
							title="Retrage partajarea"
							disabled={busy}
							onclick={() => revokeShare(s.departmentId)}>×</button
						>
					{/if}
				</div>
			{/each}
		</div>
	{/if}

	{#if showSharePicker}
		<div class="bg-tg-secondary mb-4 rounded-[10px] p-3">
			<p class="text-hint pb-2 text-xs">
				Membrii departamentului văd sarcina doar-citire (o pot folosi în blocaje) — doar
				departamentul tău o poate accepta sau edita.
			</p>
			<div class="flex gap-2">
				<select class="min-w-0 flex-1" bind:value={shareSel}>
					<option value="">Alege departamentul…</option>
					{#each deptOpts.filter((d) => d.id !== task.rootId) as d (d.id)}
						<option value={String(d.id)}>{d.name}</option>
					{/each}
					{#if deptOpts.filter((d) => d.id !== task.rootId).length === 0}
						<option value="">(niciun alt departament)</option>
					{/if}
				</select>
				<button class="btn-small" disabled={busy || !shareSel} onclick={sendShare}>
					Partajează
				</button>
				<button
					type="button"
					class="btn-small btn-secondary"
					onclick={() => (showSharePicker = false)}>Renunță</button
				>
			</div>
		</div>
	{/if}

	{#if error}
		<p class="text-danger pb-2">{error}</p>
	{/if}

	<!--
		Primary actions right after identity + description: this is the question a
		task screen exists to answer ("what do I do about this?"), so it shouldn't
		be buried under metadata, subtasks and comments.
	-->
	{#if task.status !== 'finished' && task.status !== 'canceled'}
		<div class="mb-4 flex flex-col gap-2">
			{#if task.suggestion === null && !isAssignee && !canEdit && task.requiresApproval}
				<button class="w-full py-3" onclick={raiseHand} disabled={busy}>Mă ofer</button>
			{:else if task.suggestion === null && !isAssignee}
				<!-- Events recruit participants, not responsibles -->
				<button class="w-full py-3" onclick={claim} disabled={busy}>
					{task.kind === 'event' ? 'Particip' : 'Acceptă sarcina'}
				</button>
			{/if}
			{#if isAssigneeOrAdmin}
				<button
					class="w-full py-3 {finishIsOverride ? 'btn-secondary' : ''}"
					onclick={finish}
					disabled={busy}
				>
					Terminată
				</button>
				{#if confirmingFinish}
					<div class="bg-tg-secondary rounded-[10px] p-3">
						<p class="text-danger mb-2 text-[13px]">Sigur ai terminat sarcina?</p>
						<div class="flex gap-2">
							<button class="flex-1 py-2.5" onclick={finish} disabled={busy}>Da, termină</button>
							<button
								class="btn-secondary flex-1 py-2.5"
								onclick={() => (confirmingFinish = false)}
								disabled={busy}>Nu</button
							>
						</div>
					</div>
				{/if}
			{/if}
			{#if canRefuse}
				<button class="bg-tg-secondary text-tg-danger w-full py-3" onclick={refuse} disabled={busy}>
					Renunță
				</button>
				{#if confirmingRefuse}
					<div class="bg-tg-secondary rounded-[10px] p-3">
						<p class="text-danger mb-2 text-[13px]">Sigur renunți la sarcină?</p>
						<div class="flex gap-2">
							<button class="flex-1 py-2.5" onclick={refuse} disabled={busy}>Da, renunț</button>
							<button
								class="btn-secondary flex-1 py-2.5"
								onclick={() => (confirmingRefuse = false)}
								disabled={busy}>Nu</button
							>
						</div>
					</div>
				{/if}
			{/if}
			{#if canCancel}
				<button class="bg-tg-secondary text-tg-danger w-full py-3" onclick={cancel} disabled={busy}>
					Anulează
				</button>
				{#if confirmingCancel}
					<div class="bg-tg-secondary rounded-[10px] p-3">
						<p class="text-danger mb-2 text-[13px]">Sigur anulezi sarcina?</p>
						<div class="flex gap-2">
							<button class="flex-1 py-2.5" onclick={cancel} disabled={busy}>Da, anulează</button>
							<button
								class="btn-secondary flex-1 py-2.5"
								onclick={() => (confirmingCancel = false)}
								disabled={busy}>Nu</button
							>
						</div>
					</div>
				{/if}
			{/if}
		</div>
	{:else if task.status === 'canceled' && canUncancel}
		<div class="mb-4 flex flex-col gap-2">
			<button class="bg-tg-secondary w-full py-3" onclick={uncancel} disabled={busy}>
				Reactivează
			</button>
			{#if confirmingUncancel}
				<div class="bg-tg-secondary rounded-[10px] p-3">
					<p class="text-danger mb-2 text-[13px]">Sigur reactivezi sarcina?</p>
					<div class="flex gap-2">
						<button class="flex-1 py-2.5" onclick={uncancel} disabled={busy}>Da, reactivează</button
						>
						<button
							class="btn-secondary flex-1 py-2.5"
							onclick={() => (confirmingUncancel = false)}
							disabled={busy}>Nu</button
						>
					</div>
				</div>
			{/if}
		</div>
	{/if}

	{#if confirmingDelete}
		<div class="bg-tg-secondary rounded-[10px] p-3">
			<p class="text-danger mb-2 text-[13px]">
				Sigur ștergi sarcina? Rămâne în coș pentru {TRASH_RETENTION_LABEL.toLowerCase()} și poate fi restaurată
				până atunci.
			</p>
			<div class="flex gap-2">
				<button class="flex-1 py-2.5" onclick={del} disabled={busy}>Da, șterge</button>
				<button
					class="btn-secondary flex-1 py-2.5"
					onclick={() => (confirmingDelete = false)}
					disabled={busy}>Nu</button
				>
			</div>
		</div>
	{/if}

	<!-- Relations (blockers + subtasks) live in one collapsible panel. -->
	{#if showRelations}
		<details class="panel mb-4" bind:open={subsOpen}>
			<summary class="panel-summary">
				<span>Sub-sarcini</span>
				<span class="flex items-center gap-1.5">
					{#if task.blockedBy.length > 0}
						<span class="meta meta-danger">
							{task.blockedBy.length === 1
								? `#${task.blockedBy[0].id}`
								: `${task.blockedBy.length} blocaje`}
						</span>
					{/if}
					{#if task.subtaskTotal > 0}
						<span class="meta">{task.subtaskTotal - task.subtaskOpen}/{task.subtaskTotal}</span>
					{/if}
				</span>
			</summary>

			<div class="pt-3">
				{#if showBlockerPicker && blockerCandidates.length > 0}
					<form
						class="mb-3 flex items-center gap-2"
						onsubmit={(e) => {
							e.preventDefault();
							addBlocker();
						}}
					>
						<select class="min-w-0 flex-1" bind:value={blockerSel} bind:this={blockerSelect}>
							<option value="">Alege sarcina blocantă…</option>
							{#each blockerCandidates as t (t.id)}
								<option value={String(t.id)}>#{t.id} {t.title}</option>
							{/each}
						</select>
						<button type="submit" class="btn-small" disabled={busy || !blockerSel}>Adaugă</button>
					</form>
				{/if}

				{#each task.blockedBy as blocker (blocker.id)}
					<p class="text-hint mb-2 text-sm">
						Blocată de
						<a class="text-tg-link" href={resolve(`/tasks/${blocker.id}`)}
							>#{blocker.id}
							{blocker.title}</a
						>
						<button
							type="button"
							class="text-tg-danger ml-1 bg-transparent p-0 text-base leading-none"
							title="Elimină dependența"
							disabled={busy}
							onclick={() => removeBlocker(blocker.id)}>×</button
						>
					</p>
				{/each}

				{#if task.subtasks.length > 0}
					<ul class="border-tg-separator {task.blockedBy.length > 0 ? 'border-t' : ''}">
						{#each task.subtasks as sub (sub.id)}
							<li
								class="border-tg-separator flex items-center justify-between gap-2 border-b py-2 text-sm last:border-b-0"
							>
								<a
									class="text-tg-text min-w-0 flex-1 truncate no-underline"
									href={resolve(`/tasks/${sub.id}`)}
								>
									#{sub.id}
									{sub.title}
								</a>
								<span class="meta shrink-0">{STATUS_LABELS[sub.status]}</span>
							</li>
						{/each}
					</ul>
				{/if}

				{#if canEdit}
					<form
						class="mt-3 flex gap-2"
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
							bind:this={subInput}
							maxlength={200}
						/>
						<button type="submit" class="btn-small" disabled={subBusy || !subTitle.trim()}>
							{subBusy ? '…' : 'Adaugă'}
						</button>
					</form>
					{#if subError}
						<p class="text-danger pt-2">{subError}</p>
					{/if}
				{/if}
			</div>
		</details>
	{/if}

	<!-- Comments flow directly in the page: no card, just the thread. -->
	<div class="border-tg-separator mb-4 border-t pt-3">
		<p class="text-hint mb-2 text-[13px]">Comentarii</p>
		<form
			class="mb-1 flex items-center gap-2"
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
			<button type="submit" class="btn-secondary" disabled={busy || !noteText.trim()}
				>Trimite</button
			>
		</form>
		{#if task.notes.length === 0}
			<p class="text-hint pt-1 text-sm">Niciun comentariu.</p>
		{:else}
			<ul>
				{#each task.notes as note (note.id)}
					<li class="border-tg-separator border-b py-2 text-[13px] last:border-b-0">
						<span class="text-hint">{note.authorId ? displayName(note.authorId) : 'anonim'}:</span>
						{note.text}
					</li>
				{/each}
			</ul>
		{/if}
	</div>
{/if}
