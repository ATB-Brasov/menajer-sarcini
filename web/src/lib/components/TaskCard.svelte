<script lang="ts">
	import { resolve } from '$app/paths';
	import { STATUS_LABELS, formatShortDate, type TaskListItem } from '$lib/types';
	import { haptic } from '$lib/telegram';

	let {
		task,
		meId,
		onaccept,
		onfinish
	}: {
		task: TaskListItem;
		meId: number | null;
		onaccept: (id: number) => Promise<void>;
		onfinish: (id: number) => Promise<void>;
	} = $props();

	let busy = $state(false);

	const canAccept = $derived(task.status === 'idle');
	const canFinish = $derived(task.status === 'working' && task.assigneeId === meId);
	const overdue = $derived(
		task.deadline !== null &&
			task.status !== 'finished' &&
			task.status !== 'canceled' &&
			new Date(task.deadline).getTime() < Date.now()
	);
	const initials = $derived(
		(task.assigneeName ?? '')
			.split(' ')
			.filter(Boolean)
			.map((part) => part.charAt(0).toUpperCase())
			.slice(0, 2)
			.join('')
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

<li class="flex items-center gap-1 border-b border-tg-separator">
	<a class="min-w-0 flex-1 py-3 no-underline" href={resolve(`/tasks/${task.id}`)}>
		<div class="text-tg-text font-medium leading-snug">
			<span class="text-hint">#{task.id}</span>
			{task.title}
		</div>
		<div class="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
			<span
				class="badge {task.status === 'working'
					? 'badge-working'
					: task.status === 'finished'
						? 'badge-finished'
						: task.status === 'canceled'
							? 'badge-canceled'
							: ''}">{STATUS_LABELS[task.status]}</span
			>
			{#if task.assigneeName}
				<span class="assignee" title={task.assigneeName}>{initials}</span>
			{/if}
			{#if task.deadline}
				<span class={overdue ? 'text-danger' : 'text-hint'}>
					⏳ {formatShortDate(task.deadline)}
				</span>
			{/if}
			<span class="text-hint">{task.points} pts</span>
		</div>
	</a>
	<div class="flex shrink-0 items-center pr-1">
		{#if canAccept}
			<button class="btn-small" disabled={busy} onclick={() => act(onaccept)}>Ia</button>
		{:else if canFinish}
			<button class="btn-small btn-done" disabled={busy} onclick={() => act(onfinish)}>Gata</button>
		{:else}
			<span class="text-hint text-2xl leading-none">›</span>
		{/if}
	</div>
</li>
