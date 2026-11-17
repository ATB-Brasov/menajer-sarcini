<script lang="ts">
	import { resolve } from '$app/paths';
	import { invalidateAll } from '$app/navigation';
	import { api, isAdmin } from '$lib/api';
	import { haptic } from '$lib/telegram';

	let { data } = $props();

	let me = $derived(data.volunteer);
	let projects = $derived(data.projects);
	let error = $state<string | null>(null);
	let showNew = $state(false);
	let title = $state('');
	let description = $state('');
	let creating = $state(false);

	const canCreate = $derived(me !== null && isAdmin(me.role));

	async function toggleFollow(id: number, following: boolean) {
		error = null;
		try {
			if (following) await api.unfollowProject(id);
			else await api.followProject(id);
			haptic('success');
			await invalidateAll();
		} catch (e) {
			haptic('error');
			error = e instanceof Error ? e.message : String(e);
		}
	}

	async function create() {
		if (!title.trim() || creating) return;
		creating = true;
		error = null;
		try {
			await api.createProject({
				title: title.trim(),
				description: description.trim() || undefined
			});
			title = '';
			description = '';
			showNew = false;
			haptic('success');
			await invalidateAll();
		} catch (e) {
			haptic('error');
			error = e instanceof Error ? e.message : String(e);
		} finally {
			creating = false;
		}
	}
</script>

<div class="flex items-center justify-between pt-2 pb-3">
	<h1 class="text-xl font-bold">Proiecte</h1>
	{#if canCreate}
		<button type="button" class="btn-small" onclick={() => (showNew = !showNew)}>
			{showNew ? 'Închide' : 'Proiect nou'}
		</button>
	{/if}
</div>

{#if showNew}
	<form
		class="bg-tg-section mb-4 flex flex-col gap-2 rounded-xl p-3"
		onsubmit={(e) => {
			e.preventDefault();
			create();
		}}
	>
		<input type="text" placeholder="Titlu…" bind:value={title} maxlength={200} />
		<textarea placeholder="Descriere (opțional)…" rows={2} bind:value={description} maxlength={2000}
		></textarea>
		<button type="submit" disabled={creating || !title.trim()}>
			{creating ? 'Se creează…' : 'Creează'}
		</button>
	</form>
{/if}

{#if error}
	<p class="text-danger">{error}</p>
{:else if projects.length === 0}
	<p class="text-hint">Niciun proiect încă.</p>
{:else}
	<ul class="flex flex-col gap-2">
		{#each projects as project (project.id)}
			<li class="bg-tg-section flex flex-col gap-2 rounded-xl border border-tg-separator p-3">
				<div class="flex items-center justify-between gap-2">
					<a
						class="text-tg-text min-w-0 flex-1 font-medium no-underline"
						href={resolve(`/proiecte/${project.id}`)}
					>
						{project.title}
					</a>
					{#if project.scope === 'department'}
						<span class="badge">pe departamente</span>
					{/if}
					{#if project.status === 'archived'}
						<span class="badge">Arhivat</span>
					{/if}
				</div>
				{#if project.description}
					<p class="text-hint line-clamp-2 text-sm">{project.description}</p>
				{/if}
				<div class="text-hint flex items-center gap-3 text-xs">
					<span>{project.taskCount} sarcini</span>
					<span>{project.followerCount} participanți</span>
					{#if project.following}
						<button
							type="button"
							class="btn-small btn-secondary ml-auto"
							onclick={() => toggleFollow(project.id, project.following)}
						>
							Renunță
						</button>
					{:else if project.canJoin}
						<button
							type="button"
							class="btn-small ml-auto"
							onclick={() => toggleFollow(project.id, project.following)}
						>
							Participă
						</button>
					{:else}
						<span
							class="text-hint ml-auto text-xs"
							title="Acest proiect primește doar membrii departamentelor legate"
							>doar departamente</span
						>
					{/if}
				</div>
			</li>
		{/each}
	</ul>
{/if}
