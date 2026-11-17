<script lang="ts">
	import { resolve } from '$app/paths';
	import {
		STATUS_LABELS,
		IMPORTANCE_LABELS,
		formatShortDate,
		telegramContextLink,
		type TaskListItem
	} from '$lib/types';
	import { haptic } from '$lib/telegram';

	let {
		task,
		meId,
		onaccept,
		onfinish,
		onhand,
		offered = false
	}: {
		task: TaskListItem;
		meId: number | null;
		onaccept: (id: number) => Promise<void>;
		onfinish: (id: number) => Promise<void>;
		onhand?: (id: number) => Promise<void>;
		/** I already raised a hand on this curated task. */
		offered?: boolean;
	} = $props();

	let busy = $state(false);
	/** Link back to the Telegram message the task was created from (null: none). */
	const contextLink = $derived(telegramContextLink(task));

	const isAssignee = $derived(meId !== null && task.assigneeIds.includes(meId));
	const canClaim = $derived(
		task.status !== 'finished' &&
			task.status !== 'canceled' &&
			!task.inFlow &&
			!isAssignee &&
			!task.requiresApproval &&
			(task.neededAssignees === null || task.assigneeIds.length < task.neededAssignees)
	);
	const canRaiseHand = $derived(
		task.status !== 'finished' &&
			task.status !== 'canceled' &&
			!task.inFlow &&
			!isAssignee &&
			task.requiresApproval &&
			onhand !== undefined
	);
	const canFinish = $derived(task.status === 'working' && isAssignee);
	const overdue = $derived(
		task.deadline !== null &&
			task.status !== 'finished' &&
			task.status !== 'canceled' &&
			new Date(task.deadline).getTime() < Date.now()
	);
	const capacity = $derived(
		task.neededAssignees !== null ? `${task.assigneeIds.length}/${task.neededAssignees}` : null
	);

	async function act(action: (id: number) => Promise<void>) {
		if (busy) return;
		busy = true;
		try {
			await action(task.id);
			haptic('success');
		} catch {
			haptic('error');
		} finally {
			busy = false;
		}
	}
</script>

<!--
	Single task card used in both tabs and the completed disclosure.
	Status: text pill (primary signal) + thin left accent (secondary).
-->
<li
	class="task-card flex flex-col gap-2 rounded-xl border border-tg-separator p-3
		{task.status === 'working'
		? 'border-l-2 border-l-tg-accent'
		: task.status === 'finished'
			? 'border-l-2 border-l-tg-success'
			: ''}"
>
	<div class="flex items-center justify-between gap-2">
		<span class="text-hint text-xs">
			#{task.id}{task.parentTitle ? ` · ↳ ${task.parentTitle}` : ''}
			{#if task.groupTitle || contextLink}
				·
				{#if contextLink}
					<!-- External Telegram URL, not a route — resolve() doesn't apply -->
					<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
					<a href={contextLink} target="_blank" rel="noreferrer" class="underline">
						{task.groupTitle ?? 'Telegram'} ↗
					</a>
				{:else}
					{task.groupTitle}
				{/if}
			{/if}
		</span>
		<span
			class="badge {task.status === 'working'
				? 'badge-working'
				: task.status === 'finished'
					? 'badge-finished'
					: task.status === 'canceled'
						? 'badge-canceled'
						: ''}">{STATUS_LABELS[task.status]}</span
		>
	</div>

	<a class="no-underline" href={resolve(`/tasks/${task.id}`)}>
		<div class="text-tg-text leading-snug font-medium">{task.title}</div>
	</a>

	{#if task.blockedBy.length > 0 || task.subtaskTotal > 0}
		<div class="flex flex-wrap items-center gap-2 text-xs">
			{#each task.blockedBy as blocker (blocker.id)}
				<span class="badge badge-canceled" title={blocker.title}>blocată de #{blocker.id}</span>
			{/each}
			{#if task.subtaskTotal > 0}
				<span class="text-hint">
					↳ {task.subtaskTotal - task.subtaskOpen}/{task.subtaskTotal} sub-sarcini
				</span>
			{/if}
		</div>
	{/if}

	<div class="text-hint flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
		{#if task.shared}
			<span class="badge">partajat</span>
		{/if}
		{#if task.importance !== 'normal'}
			<span class={task.importance === 'urgent' ? 'text-danger' : ''}>
				{IMPORTANCE_LABELS[task.importance]}
			</span>
		{/if}
		{#if task.assigneeNames.length > 0}
			<span class="inline-flex items-center gap-1">
				<svg
					class="h-3.5 w-3.5"
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					stroke-width="1.5"
					stroke-linecap="round"
					stroke-linejoin="round"
				>
					<path
						d="M15.75 6a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0zM4.501 20.118a7.5 7.5 0 0114.998 0A17.933 17.933 0 0112 21.75c-2.676 0-5.216-.584-7.499-1.632z"
					/>
				</svg>
				{task.assigneeNames.join(', ')}{capacity ? ` (${capacity})` : ''}
			</span>
		{:else if capacity}
			<span>{capacity} locuri</span>
		{/if}
		{#if task.candidateCount > 0}
			<span>{task.candidateCount} interesați</span>
		{/if}
		{#if task.deadline}
			<span
				class={overdue
					? 'text-danger inline-flex items-center gap-1'
					: 'inline-flex items-center gap-1'}
			>
				<svg
					class="h-3.5 w-3.5"
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					stroke-width="1.5"
					stroke-linecap="round"
					stroke-linejoin="round"
				>
					<path
						d="M6.75 3v2.25M17.25 3v2.25M3 18.75V7.5a2.25 2.25 0 012.25-2.25h13.5A2.25 2.25 0 0121 7.5v11.25m-18 0A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75m-18 0v-7.5A2.25 2.25 0 015.25 9h13.5A2.25 2.25 0 0121 11.25v7.5"
					/>
				</svg>
				{formatShortDate(task.deadline)}
			</span>
		{/if}
		<span class="inline-flex items-center gap-1">
			<svg
				class="h-3.5 w-3.5"
				viewBox="0 0 24 24"
				fill="none"
				stroke="currentColor"
				stroke-width="1.5"
				stroke-linecap="round"
				stroke-linejoin="round"
			>
				<path
					d="M11.48 3.499a.562.562 0 011.04 0l2.125 5.111a.563.563 0 00.475.345l5.518.442c.499.04.701.663.321.988l-4.204 3.602a.563.563 0 00-.182.557l1.285 5.385a.562.562 0 01-.84.61l-4.725-2.885a.562.562 0 00-.586 0L6.982 20.54a.562.562 0 01-.84-.61l1.285-5.386a.562.562 0 00-.182-.557l-4.204-3.602a.562.562 0 01.321-.988l5.518-.442a.563.563 0 00.475-.345L11.48 3.5z"
				/>
			</svg>
			{task.points} pts
		</span>
	</div>

	{#if canClaim || canRaiseHand || canFinish}
		<div class="flex justify-end">
			{#if canClaim}
				<!-- Events recruit participants, not responsibles -->
				<button class="btn-small" disabled={busy} onclick={() => act(onaccept)}>
					{task.kind === 'event' ? 'Particip' : 'Accept'}
				</button>
			{:else if canRaiseHand}
				<button class="btn-small" disabled={busy || offered} onclick={() => act(onhand!)}>
					{offered ? 'Ofertă trimisă' : 'Mă ofer'}
				</button>
			{:else}
				<button class="btn-small btn-done" disabled={busy} onclick={() => act(onfinish)}>
					Gata
				</button>
			{/if}
		</div>
	{/if}
</li>

<style>
	.task-card {
		background: var(--tg-section-bg);
	}
</style>
