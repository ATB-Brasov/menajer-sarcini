<script lang="ts">
	import { resolve } from '$app/paths';
	import { invalidateAll } from '$app/navigation';
	import { api, isAdmin, volunteerName } from '$lib/api';
	import { STATUS_LABELS, type Project, type TaskListItem, type Volunteer } from '$lib/types';
	import { haptic } from '$lib/telegram';

	let { data } = $props();

	let project = $derived(data.project as Project | null);
	let tasks = $derived((data.tasks ?? []) as TaskListItem[]);
	let followers = $derived((data.followers ?? []) as Volunteer[]);
	let me = $derived(data.volunteer);
	let error = $state<string | null>(null);

	const open = $derived(tasks.filter((t) => t.status !== 'finished' && t.status !== 'canceled'));
	const done = $derived(tasks.filter((t) => t.status === 'finished'));
	/** Board's at-a-glance staffing signal: open tasks with nobody on them. */
	const unstaffed = $derived(open.filter((t) => t.assigneeIds.length === 0));
	const canPreassign = $derived(me !== null && isAdmin(me.role));

	// Per-task follower pick for the preassign action (admin only).
	let picks = $state<Record<number, number | ''>>({});

	async function preassign(taskId: number) {
		const volunteerId = picks[taskId];
		if (!volunteerId || !project) return;
		error = null;
		try {
			await api.preassign(project.id, taskId, Number(volunteerId));
			haptic('success');
			picks = { ...picks, [taskId]: '' };
			await invalidateAll();
		} catch (e) {
			haptic('error');
			error = e instanceof Error ? e.message : String(e);
		}
	}
</script>

<a class="text-tg-link inline-block pb-1 no-underline" href={resolve('/proiecte')}>← proiecte</a>

{#if !project}
	<p>Proiectul nu există.</p>
{:else}
	<h1 class="pt-2 pb-1 text-xl font-bold">{project.title}</h1>
	{#if project.description}
		<p class="text-hint pb-3 text-sm whitespace-pre-wrap">{project.description}</p>
	{/if}

	{#if error}
		<p class="text-danger pt-2">{error}</p>
	{/if}

	{#if unstaffed.length > 0}
		<p class="mb-3 rounded-lg border border-tg-separator bg-tg-section p-2 text-sm">
			<span class="text-danger font-semibold">{unstaffed.length}</span>
			{unstaffed.length === 1 ? 'sarcină deschisă' : 'sarcini deschise'} fără responsabil
		</p>
	{/if}

	<h2 class="text-tg-hint pt-2 pb-2 text-base font-semibold">Deschise ({open.length})</h2>
	{#if open.length === 0}
		<p class="text-hint">Nicio sarcină deschisă.</p>
	{:else}
		<ul class="flex flex-col gap-1">
			{#each open as task (task.id)}
				<li class="border-tg-separator border-b py-2 text-sm last:border-b-0">
					<div class="flex flex-wrap items-center gap-x-2 gap-y-1">
						<a class="text-tg-text no-underline" href={resolve(`/tasks/${task.id}`)}>
							#{task.id}
							{task.title}
						</a>
						<span class="badge {task.status === 'working' ? 'badge-working' : ''}"
							>{STATUS_LABELS[task.status]}</span
						>
						<span class="text-hint text-xs {task.assigneeIds.length === 0 ? 'text-danger' : ''}">
							{task.assigneeNames.length > 0 ? task.assigneeNames.join(', ') : 'neasignat'}
						</span>
					</div>
					{#if canPreassign && followers.length > 0 && task.assigneeIds.length === 0}
						<div class="mt-1 flex items-center gap-2">
							<select
								class="min-w-0 flex-1 text-sm"
								bind:value={picks[task.id]}
								aria-label="Alege voluntar"
							>
								<option value="" disabled selected>Alege un participant…</option>
								{#each followers as follower (follower.id)}
									<option value={follower.id}>{volunteerName(follower)}</option>
								{/each}
							</select>
							<button
								type="button"
								class="btn-small shrink-0"
								disabled={!picks[task.id]}
								onclick={() => preassign(task.id)}
							>
								Asignează
							</button>
						</div>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}

	{#if done.length > 0}
		<h2 class="text-tg-hint pt-4 pb-2 text-base font-semibold">Terminate ({done.length})</h2>
		<ul class="flex flex-col gap-1">
			{#each done as task (task.id)}
				<li class="border-tg-separator border-b py-2 text-sm last:border-b-0">
					<a class="text-tg-text no-underline" href={resolve(`/tasks/${task.id}`)}>
						#{task.id}
						{task.title}
					</a>
				</li>
			{/each}
		</ul>
	{/if}

	{#if followers.length > 0}
		<h2 class="text-tg-hint pt-4 pb-2 text-base font-semibold">
			Participanți ({followers.length})
		</h2>
		<p class="text-hint text-sm">{followers.map(volunteerName).join(', ')}</p>
	{/if}
{/if}
