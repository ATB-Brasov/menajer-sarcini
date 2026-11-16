<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { api, isAdmin, volunteerName, type Department, type Volunteer } from '$lib/api';
	import { haptic } from '$lib/telegram';

	let { data } = $props();

	let departments = $derived(data.departments);
	let volunteers = $derived(data.volunteers);
	let me = $derived(data.volunteer);
	let error = $state<string | null>(null);
	let busy = $state(false);

	const names = $derived(new Map(volunteers.map((v) => [v.id, volunteerName(v)])));
	const roleOf = $derived(new Map(volunteers.map((v) => [v.id, v.role])));

	const owner = $derived(me !== null && me.role === 'owner');

	/** Owner, or an administrator who belongs to that department (§4.2/D3). */
	function canEdit(d: Department): boolean {
		if (me === null) return false;
		return me.role === 'owner' || (isAdmin(me.role) && d.memberIds.includes(me.id));
	}

	/** Administrator-role targets are the dept-admin assignment (owner-only). */
	function privileged(id: number): boolean {
		const r = roleOf.get(id);
		return r === 'owner' || r === 'administrator';
	}

	// --- create ---
	let newName = $state('');

	// --- rename ---
	let editingId = $state<number | null>(null);
	let editName = $state('');

	function startEdit(d: Department) {
		editName = d.name;
		editingId = d.id;
	}

	// --- membership ---
	let pickingId = $state<number | null>(null);
	let memberSel = $state('');

	function candidates(d: Department): Volunteer[] {
		return volunteers.filter((v) => !d.memberIds.includes(v.id));
	}

	// --- delete confirm ---
	let confirmingId = $state<number | null>(null);

	async function run(action: () => Promise<unknown>): Promise<void> {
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

	function addDepartment() {
		const name = newName.trim();
		if (!name || busy) return;
		void run(async () => {
			await api.createDepartment(name);
			newName = '';
		});
	}

	function saveName(d: Department) {
		const name = editName.trim();
		if (!name || busy) return;
		void run(async () => {
			await api.updateDepartment(d.id, { name });
			editingId = null;
		});
	}

	function addMember(d: Department) {
		if (!memberSel || busy) return;
		void run(async () => {
			await api.addDepartmentMember(d.id, Number(memberSel));
			memberSel = '';
			pickingId = null;
		});
	}

	function removeMember(d: Department, memberId: number) {
		void run(() => api.removeDepartmentMember(d.id, memberId));
	}

	function removeDepartment(d: Department) {
		if (busy) return;
		if (confirmingId !== d.id) {
			confirmingId = d.id;
			return;
		}
		void run(async () => {
			await api.deleteDepartment(d.id);
			confirmingId = null;
		});
	}
</script>

<h1 class="pt-2 pb-3 text-xl font-bold">Departamente</h1>

<p class="text-hint pb-3 text-sm">
	Departamentele sunt echipele durabile ale organizației — primul nivel de filtrare a sarcinilor și
	al permisiunilor.
</p>

{#if error}
	<p class="text-danger">{error}</p>
{/if}

{#if owner}
	<div class="bg-tg-section mb-4 rounded-lg p-3">
		<h2 class="text-tg-hint pb-2 text-sm font-semibold">Adaugă departament</h2>
		<div class="flex flex-col gap-2">
			<input type="text" placeholder="Nume (ex: Dezvoltare)" bind:value={newName} maxlength={100} />
			<button type="button" onclick={addDepartment} disabled={busy || !newName.trim()}>
				{busy && !editingId ? 'Se adaugă…' : 'Adaugă'}
			</button>
		</div>
	</div>
{/if}

{#if departments.length === 0}
	<p class="text-hint">
		{owner
			? 'Niciun departament încă — creează primul mai sus.'
			: 'Niciun departament încă (le creează proprietarul).'}
	</p>
{:else}
	<ul>
		{#each departments as d (d.id)}
			<li class="border-tg-separator border-b py-3">
				<div class="flex flex-wrap items-baseline justify-between gap-2">
					<strong>{d.name}</strong>
					<span class="text-hint text-xs">
						{d.memberIds.length}
						{d.memberIds.length === 1 ? 'membru' : 'membri'}
					</span>
				</div>

				{#if d.memberIds.length > 0}
					<ul class="pt-1">
						{#each d.memberIds as mid (mid)}
							<li class="flex items-center justify-between gap-2 py-0.5 text-sm">
								<span>
									{names.get(mid) ?? `#${mid}`}
									{#if privileged(mid)}
										<span class="badge ml-1"
											>{mid === me?.id && me.role === 'owner'
												? 'proprietar'
												: 'administrator'}</span
										>
									{/if}
								</span>
								{#if canEdit(d) && (!privileged(mid) || me?.role === 'owner')}
									<button
										type="button"
										class="text-tg-danger bg-transparent p-0 text-base leading-none"
										title="Scoate din departament"
										disabled={busy}
										onclick={() => removeMember(d, mid)}>×</button
									>
								{/if}
							</li>
						{/each}
					</ul>
				{:else}
					<p class="text-hint py-1 text-sm">Niciun membru.</p>
				{/if}

				{#if canEdit(d)}
					<div class="flex flex-wrap gap-2 pt-2">
						{#if editingId === d.id}
							<input class="min-w-0 flex-1" type="text" bind:value={editName} maxlength={100} />
							<button type="button" class="btn-small" disabled={busy} onclick={() => saveName(d)}>
								Salvează
							</button>
							<button
								type="button"
								class="btn-small btn-secondary"
								onclick={() => (editingId = null)}>Renunță</button
							>
						{:else}
							<button
								type="button"
								class="btn-small btn-secondary"
								disabled={busy}
								onclick={() => startEdit(d)}
							>
								Renumește
							</button>
						{/if}

						{#if pickingId === d.id}
							<select class="min-w-0 flex-1" bind:value={memberSel}>
								<option value="">Alege un membru…</option>
								{#each candidates(d) as v (v.id)}
									<option value={String(v.id)}>{volunteerName(v)}</option>
								{/each}
							</select>
							<button
								type="button"
								class="btn-small"
								disabled={busy || !memberSel}
								onclick={() => addMember(d)}>Adaugă</button
							>
							<button
								type="button"
								class="btn-small btn-secondary"
								onclick={() => {
									pickingId = null;
									memberSel = '';
								}}>Renunță</button
							>
						{:else if candidates(d).length > 0}
							<button
								type="button"
								class="btn-small btn-secondary"
								disabled={busy}
								onclick={() => {
									pickingId = d.id;
									memberSel = '';
								}}>+ Membru</button
							>
						{/if}

						{#if owner}
							<button
								type="button"
								class="btn-small ml-auto {confirmingId === d.id
									? 'bg-tg-secondary text-tg-danger'
									: 'btn-secondary'}"
								disabled={busy}
								onclick={() => removeDepartment(d)}
							>
								{confirmingId === d.id ? 'Sigur?' : 'Șterge'}
							</button>
						{/if}
					</div>
				{/if}
			</li>
		{/each}
	</ul>
{/if}
