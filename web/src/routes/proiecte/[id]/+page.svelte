<script lang="ts">
	import { resolve } from '$app/paths';
	import { STATUS_LABELS, type Project, type TaskListItem } from '$lib/types';

	let { data } = $props();

	let project = $derived(data.project as Project | null);
	let tasks = $derived((data.tasks ?? []) as TaskListItem[]);

	const open = $derived(tasks.filter((t) => t.status !== 'finished' && t.status !== 'canceled'));
	const done = $derived(tasks.filter((t) => t.status === 'finished'));
</script>

<a class="text-tg-link inline-block pb-1 no-underline" href={resolve('/proiecte')}>← proiecte</a>

{#if !project}
	<p>Proiectul nu există.</p>
{:else}
	<h1 class="pt-2 pb-1 text-xl font-bold">{project.title}</h1>
	{#if project.description}
		<p class="text-hint pb-3 text-sm whitespace-pre-wrap">{project.description}</p>
	{/if}

	<h2 class="text-tg-hint pt-2 pb-2 text-base font-semibold">Deschise ({open.length})</h2>
	{#if open.length === 0}
		<p class="text-hint">Nicio sarcină deschisă.</p>
	{:else}
		<ul class="flex flex-col gap-1">
			{#each open as task (task.id)}
				<li class="border-tg-separator border-b py-2 text-sm last:border-b-0">
					<a class="text-tg-text no-underline" href={resolve(`/tasks/${task.id}`)}>
						#{task.id}
						{task.title}
					</a>
					<span class="badge {task.status === 'working' ? 'badge-working' : ''} ml-2"
						>{STATUS_LABELS[task.status]}</span
					>
					<span class="text-hint ml-1 text-xs">
						{task.assigneeNames.length > 0 ? task.assigneeNames.join(', ') : 'neasignat'}
					</span>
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
{/if}
