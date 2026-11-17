<script lang="ts">
	import { resolve } from '$app/paths';
	import { goto, invalidateAll } from '$app/navigation';
	import { api, volunteerName, type Department, type Volunteer } from '$lib/api';
	import type { ProjectSummary, TaskListItem } from '$lib/types';
	import TaskCard from '$lib/components/TaskCard.svelte';
	import { haptic } from '$lib/telegram';

	let { data } = $props();

	let department = $derived(data.department as Department | null);
	let volunteers = $derived(data.volunteers as Volunteer[]);
	let tasks = $derived(data.tasks as TaskListItem[]);
	let projects = $derived(data.projects as ProjectSummary[]);
	let candidateTaskIds = $derived(data.candidateTaskIds as number[]);
	let canEdit = $derived(Boolean(data.canEdit));
	let canDelete = $derived(Boolean(data.canDelete));
	let me = $derived(data.volunteer);
	let error = $state<string | null>(null);
	let busy = $state(false);

	const names = $derived(new Map(volunteers.map((v) => [v.id, volunteerName(v)])));
	const roleOf = $derived(new Map(volunteers.map((v) => [v.id, v.role])));

	const open = $derived(tasks.filter((t) => t.status !== 'finished' && t.status !== 'canceled'));
	const done = $derived(tasks.filter((t) => t.status === 'finished'));

	/** Owner-only badge for the privileged roster rows (§4.2). */
	function badgeOf(id: number): string {
		if (roleOf.get(id) === 'owner') return 'proprietar';
		if (roleOf.get(id) === 'administrator') return 'administrator';
		return '';
	}

	/** Administrator-role targets are the dept-admin assignment (owner-only). */
	function privileged(id: number): boolean {
		const r = roleOf.get(id);
		return r === 'owner' || r === 'administrator';
	}

	function canRemove(memberId: number): boolean {
		return canEdit && (!privileged(memberId) || me?.role === 'owner');
	}

	// --- rename ---
	let editing = $state(false);
	let editName = $state('');

	function startEdit() {
		if (!department) return;
		editName = department.name;
		editing = true;
	}

	// --- membership ---
	let picking = $state(false);
	let memberSel = $state('');

	const candidates = $derived(
		volunteers.filter((v) => !(department?.memberIds ?? []).includes(v.id))
	);

	// --- delete confirm ---
	let confirming = $state(false);

	async function run(action: () => Promise<unknown>): Promise<void> {
		if (busy) return;
		busy = true;
		error = null;
		try {
			await action();
			haptic('success');
			await invalidateAll();
		} catch (e) {
			haptic('error');
			error = e instanceof Error ? e.message : String(e);
		} finally {
			busy = false;
		}
	}

	function saveName() {
		if (!department) return;
		const name = editName.trim();
		if (!name || busy) return;
		void run(async () => {
			await api.updateDepartment(department.id, { name });
			editing = false;
		});
	}

	function addMember() {
		if (!department || !memberSel || busy) return;
		void run(async () => {
			await api.addDepartmentMember(department.id, Number(memberSel));
			memberSel = '';
			picking = false;
		});
	}

	function removeMember(memberId: number) {
		if (!department) return;
		void run(() => api.removeDepartmentMember(department.id, memberId));
	}

	async function removeDepartment() {
		if (!department || busy) return;
		busy = true;
		error = null;
		try {
			await api.deleteDepartment(department.id);
			haptic('success');
			// The detail route 404s without the row — leave before reloading.
			await goto(resolve('/departamente'));
		} catch (e) {
			haptic('error');
			error = e instanceof Error ? e.message : String(e);
			confirming = false;
		} finally {
			busy = false;
		}
	}

	// --- task actions (same round-trip as /sarcini) ---
	async function act(id: number, action: (id: number) => Promise<unknown>) {
		error = null;
		try {
			await action(id);
			await invalidateAll();
		} catch (e) {
			haptic('error');
			error = e instanceof Error ? e.message : String(e);
		}
	}

	const accept = (id: number) => act(id, api.claimTask);
	const finish = (id: number) => act(id, api.finishTask);
	const hand = (id: number) => act(id, api.raiseHand);
	const offered = (id: number) => candidateTaskIds.includes(id);
</script>

<a
	class="text-tg-link inline-flex min-h-11 items-center no-underline"
	href={resolve('/departamente')}>← departamente</a
>

{#if !department}
	<p>Departamentul nu există.</p>
{:else}
	<h1 class="pt-2 pb-1 text-xl font-bold">{department.name}</h1>
	<p class="text-hint pb-3 text-sm">
		{department.memberIds.length}
		{department.memberIds.length === 1 ? 'membru' : 'membri'} · {tasks.length}
		{tasks.length === 1 ? 'sarcină' : 'sarcini'} rădăcinate aici
	</p>

	{#if error}
		<p class="text-danger pb-2" role="alert">{error}</p>
	{/if}

	<!-- Roster: read-only for everyone; the writes live in the section below. -->
	<details class="panel mb-4" open>
		<summary class="panel-summary">
			<span>Membri</span>
			<span class="meta">{department.memberIds.length}</span>
		</summary>

		<ul class="pt-3">
			{#each department.memberIds as mid (mid)}
				<li class="py-1 text-sm">
					{names.get(mid) ?? `#${mid}`}
					{#if badgeOf(mid)}
						<span class="badge ml-1">{badgeOf(mid)}</span>
					{/if}
				</li>
			{:else}
				<li class="text-hint text-sm">Niciun membru.</li>
			{/each}
		</ul>
	</details>

	<!-- Management: rename + membership for owner and the department's own
		administrators, delete owner-only (§4.2/§4.3). -->
	{#if canEdit}
		<section class="bg-tg-section mb-4 rounded-lg p-3" aria-labelledby="setari-heading">
			<h2 id="setari-heading" class="text-tg-hint pb-2 text-sm font-semibold">
				Setări departament
			</h2>

			{#if editing}
				<form
					class="flex flex-col gap-2"
					onsubmit={(e) => {
						e.preventDefault();
						saveName();
					}}
				>
					<label class="text-hint flex flex-col gap-1 text-xs">
						Nume departament
						<input
							type="text"
							bind:value={editName}
							maxlength={100}
							disabled={busy}
							autocomplete="off"
						/>
					</label>
					<div class="flex gap-2">
						<button type="submit" class="flex-1" disabled={busy || !editName.trim()}>
							Salvează
						</button>
						<button
							type="button"
							class="btn-secondary flex-1"
							disabled={busy}
							onclick={() => (editing = false)}>Renunță</button
						>
					</div>
				</form>
			{:else}
				<button type="button" class="btn-small btn-secondary" disabled={busy} onclick={startEdit}>
					Renumire
				</button>
			{/if}

			<div class="pt-3">
				<h3 class="text-tg-hint pb-1 text-xs font-semibold">Membri</h3>
				<ul class="pb-2">
					{#each department.memberIds as mid (mid)}
						<li class="flex items-center justify-between gap-2 py-0.5 text-sm">
							<span>{names.get(mid) ?? `#${mid}`}</span>
							{#if canRemove(mid)}
								<button
									type="button"
									class="text-tg-danger flex min-h-11 min-w-11 items-center justify-center bg-transparent text-base leading-none"
									aria-label={`Scoate pe ${names.get(mid) ?? `#${mid}`} din departament`}
									title="Scoate din departament"
									disabled={busy}
									onclick={() => removeMember(mid)}
								>
									×
								</button>
							{/if}
						</li>
					{:else}
						<li class="text-hint text-sm">Niciun membru.</li>
					{/each}
				</ul>

				{#if picking}
					<label class="text-hint flex flex-col gap-1 text-xs">
						Adaugă membru
						<select class="text-sm" bind:value={memberSel} disabled={busy}>
							<option value="">Alege un membru…</option>
							{#each candidates as v (v.id)}
								<option value={String(v.id)}>{volunteerName(v)}</option>
							{/each}
						</select>
					</label>
					<div class="flex gap-2 pt-2">
						<button
							type="button"
							class="btn-small"
							disabled={busy || !memberSel}
							onclick={addMember}>Adaugă</button
						>
						<button
							type="button"
							class="btn-small btn-secondary"
							onclick={() => {
								picking = false;
								memberSel = '';
							}}>Renunță</button
						>
					</div>
				{:else if candidates.length > 0}
					<button
						type="button"
						class="btn-small btn-secondary"
						disabled={busy}
						onclick={() => {
							picking = true;
							memberSel = '';
						}}>Adaugă membru</button
					>
				{/if}
			</div>

			{#if canDelete}
				<div class="pt-3">
					<button
						type="button"
						class="btn-small btn-secondary"
						aria-expanded={confirming}
						aria-controls="delete-confirm"
						disabled={busy}
						onclick={() => (confirming = !confirming)}
					>
						Șterge departamentul
					</button>
					{#if confirming}
						<div id="delete-confirm" class="bg-tg-secondary mt-2 rounded-[10px] p-3">
							<p class="text-danger mb-2 text-[13px]">
								Sigur ștergi «{department.name}»? Se șterg și toate apartenențele la el. Sarcinile
								rădăcinate aici blochează ștergerea.
							</p>
							<div class="flex gap-2">
								<button type="button" class="flex-1" disabled={busy} onclick={removeDepartment}>
									Da, șterge
								</button>
								<button
									type="button"
									class="btn-secondary flex-1"
									disabled={busy}
									onclick={() => (confirming = false)}>Nu</button
								>
							</div>
						</div>
					{/if}
				</div>
			{/if}
		</section>
	{/if}

	<!-- Department-rooted tasks (§5): claim / hand / finish through TaskCard. -->
	<section aria-labelledby="sarcini-heading">
		<h2 id="sarcini-heading" class="text-tg-hint pt-2 pb-2 text-base font-semibold">
			Sarcini deschise ({open.length})
		</h2>
		{#if open.length === 0}
			<p class="text-hint">Nicio sarcină deschisă rădăcinită în acest departament.</p>
		{:else}
			<ul class="flex flex-col gap-2">
				{#each open as task (task.id)}
					<TaskCard
						{task}
						meId={me?.id ?? null}
						onaccept={accept}
						onfinish={finish}
						onhand={hand}
						offered={offered(task.id)}
					/>
				{/each}
			</ul>
		{/if}
	</section>

	{#if done.length > 0}
		<details class="panel mt-4">
			<summary class="panel-summary">
				<span>Terminate ({done.length})</span>
			</summary>
			<ul class="flex flex-col gap-2 pt-3">
				{#each done as task (task.id)}
					<TaskCard {task} meId={me?.id ?? null} onaccept={accept} onfinish={finish} />
				{/each}
			</ul>
		</details>
	{/if}

	<!-- Linked projects (§7): where the data supports it. -->
	<section aria-labelledby="proiecte-heading">
		<h2 id="proiecte-heading" class="text-tg-hint pt-4 pb-2 text-base font-semibold">
			Proiecte legate ({projects.length})
		</h2>
		{#if projects.length === 0}
			<p class="text-hint">Niciun proiect legat de acest departament.</p>
		{:else}
			<ul class="flex flex-col gap-1">
				{#each projects as project (project.id)}
					<li class="border-tg-separator border-b py-2 text-sm last:border-b-0">
						<a
							class="text-tg-text block font-medium no-underline"
							href={resolve(`/proiecte/${project.id}`)}
						>
							{project.title}
						</a>
						<span class="text-hint text-xs">
							{project.taskCount} sarcini · {project.followerCount} participanți
							{#if project.status === 'archived'}
								· arhivat
							{/if}
						</span>
					</li>
				{/each}
			</ul>
		{/if}
	</section>
{/if}

<style>
	/* 44px touch targets for every control rendered by this page. */
	button {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-height: 44px;
	}

	input,
	select,
	summary {
		min-height: 44px;
	}

	/* Keyboard focus must stay visible on every control of this page. */
	a:focus-visible,
	button:focus-visible,
	input:focus-visible,
	select:focus-visible,
	summary:focus-visible {
		outline: 2px solid var(--tg-accent);
		outline-offset: 2px;
	}
</style>
