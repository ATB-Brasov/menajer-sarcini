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

	// --- project governance (§7) ---
	let leads = $derived((data.leads ?? []) as Volunteer[]);
	let volunteers = $derived((data.volunteers ?? []) as Volunteer[]);
	let departments = $derived(data.departments ?? []);
	let projectDeptIds = $derived((data.projectDeptIds ?? []) as number[]);
	let canGovern = $derived(Boolean(data.canGovern));
	let canAssignLeads = $derived(Boolean(data.canAssignLeads));
	let busy = $state(false);
	let deptSel = $state('');
	let leadSel = $state('');

	const linkedDepartments = $derived(departments.filter((d) => projectDeptIds.includes(d.id)));
	const linkableDepartments = $derived(departments.filter((d) => !projectDeptIds.includes(d.id)));
	const leadIds = $derived(new Set(leads.map((l) => l.id)));
	const leadCandidates = $derived(volunteers.filter((v) => !leadIds.has(v.id)));

	async function govern(action: () => Promise<unknown>): Promise<void> {
		if (busy) return;
		busy = true;
		error = null;
		try {
			await action();
			haptic('success');
			deptSel = '';
			leadSel = '';
			await invalidateAll();
		} catch (e) {
			haptic('error');
			error = e instanceof Error ? e.message : String(e);
		} finally {
			busy = false;
		}
	}

	function setScope(value: string) {
		if (!project) return;
		void govern(() => api.updateProject(project.id, { scope: value as 'global' | 'department' }));
	}

	function linkDept() {
		if (!project || !deptSel) return;
		void govern(() => api.linkProjectDepartment(project.id, Number(deptSel)));
	}

	function unlinkDept(departmentId: number) {
		if (!project) return;
		void govern(() => api.unlinkProjectDepartment(project.id, departmentId));
	}

	function addLead() {
		if (!project || !leadSel) return;
		void govern(() => api.addProjectLead(project.id, Number(leadSel)));
	}

	function removeLead(volunteerId: number) {
		if (!project) return;
		void govern(() => api.removeProjectLead(project.id, volunteerId));
	}

	/** The last link of a dept-scoped project cannot be removed (§7). */
	const lastLinkLocked = $derived(project?.scope === 'department' && projectDeptIds.length === 1);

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

	<!-- Project governance (§7): scope, department links (the D8 flip), leads. -->
	{#if canGovern}
		<div class="bg-tg-section mb-4 rounded-lg p-3">
			<h2 class="text-tg-hint pb-2 text-sm font-semibold">Guvernare proiect</h2>

			<label class="text-hint flex flex-col gap-1 text-xs">
				Mod acces
				<select
					class="text-sm"
					value={project.scope}
					disabled={busy}
					onchange={(e) => setScope(e.currentTarget.value)}
				>
					<option value="global">Global — oricine se poate alătura</option>
					<option value="department" disabled={projectDeptIds.length === 0}>
						Departament — doar membrii departamentelor legate
					</option>
				</select>
			</label>

			<h3 class="text-tg-hint pt-3 pb-1 text-xs font-semibold">Departamente legate</h3>
			{#if linkedDepartments.length === 0}
				<p class="text-hint text-xs">
					Niciunul — proiectul rămâne deschis tuturor; prima legătură face regulile stricte pentru
					administratori.
				</p>
			{:else}
				<div class="flex flex-wrap items-center gap-2 pb-1 text-sm">
					{#each linkedDepartments as d (d.id)}
						<span class="bg-tg-secondary inline-flex items-center gap-1 rounded px-2 py-0.5">
							{d.name}
							<button
								type="button"
								class="text-tg-danger bg-transparent p-0 text-base leading-none"
								title={lastLinkLocked
									? 'Proiectul departamental păstrează cel puțin un departament'
									: 'Dezleagă'}
								disabled={busy || lastLinkLocked}
								onclick={() => unlinkDept(d.id)}>×</button
							>
						</span>
					{/each}
				</div>
			{/if}
			{#if linkableDepartments.length > 0}
				<div class="flex gap-2 pt-1">
					<select class="min-w-0 flex-1 text-sm" bind:value={deptSel} disabled={busy}>
						<option value="">Alege departamentul…</option>
						{#each linkableDepartments as d (d.id)}
							<option value={String(d.id)}>{d.name}</option>
						{/each}
					</select>
					<button type="button" class="btn-small" disabled={busy || !deptSel} onclick={linkDept}>
						Leagă
					</button>
				</div>
			{/if}

			<h3 class="text-tg-hint pt-3 pb-1 text-xs font-semibold">Administratori de proiect</h3>
			{#if leads.length === 0}
				<p class="text-hint text-xs">Niciunul.</p>
			{:else}
				<ul class="pb-1 text-sm">
					{#each leads as l (l.id)}
						<li class="flex items-center justify-between gap-2 py-0.5">
							<span>{volunteerName(l)}{l.id === me?.id ? ' (tu)' : ''}</span>
							{#if canGovern || l.id === me?.id}
								<button
									type="button"
									class="text-tg-danger bg-transparent p-0 text-base leading-none"
									title={l.id === me?.id ? 'Ieși din conducere' : 'Scoate'}
									data-volunteer-id={l.id}
									disabled={busy}
									onclick={() => removeLead(l.id)}>×</button
								>
							{/if}
						</li>
					{/each}
				</ul>
			{/if}
			{#if canAssignLeads && leadCandidates.length > 0}
				<div class="flex gap-2 pt-1">
					<select class="min-w-0 flex-1 text-sm" bind:value={leadSel} disabled={busy}>
						<option value="">Alege un membru…</option>
						{#each leadCandidates as v (v.id)}
							<option value={String(v.id)}>{volunteerName(v)}</option>
						{/each}
					</select>
					<button type="button" class="btn-small" disabled={busy || !leadSel} onclick={addLead}>
						Numește
					</button>
				</div>
			{/if}
		</div>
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
