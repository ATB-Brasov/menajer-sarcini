<script lang="ts">
	import { resolve } from '$app/paths';
	import { invalidateAll } from '$app/navigation';
	import { api } from '$lib/api';
	import { haptic } from '$lib/telegram';

	let { data } = $props();

	let departments = $derived(data.departments);
	let me = $derived(data.volunteer);
	let error = $state<string | null>(null);
	let creating = $state(false);
	/** Create form stays collapsed until asked for — the list is the page. */
	let showNew = $state(false);

	const owner = $derived(me !== null && me.role === 'owner');

	// --- create (owner-only, §4.3); management lives on the detail page ---
	let newName = $state('');

	async function addDepartment() {
		const name = newName.trim();
		if (!name || creating) return;
		creating = true;
		error = null;
		try {
			await api.createDepartment(name);
			newName = '';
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

<h1 class="pt-2 pb-3 text-xl font-bold">Departamente</h1>

<p class="text-hint pb-3 text-sm">
	Departamentele sunt echipele durabile ale organizației — primul nivel de filtrare a sarcinilor și
	al permisiunilor.
</p>

<p class="text-danger" aria-live="polite">{error ?? ''}</p>

{#if owner}
	<button
		type="button"
		class="btn-secondary mb-3 min-h-11 w-full"
		aria-expanded={showNew}
		aria-controls="new-department"
		onclick={() => (showNew = !showNew)}
	>
		{showNew ? 'Renunță' : 'Departament nou'}
	</button>

	{#if showNew}
		<section
			id="new-department"
			class="bg-tg-section mb-4 rounded-lg p-3"
			aria-labelledby="adauga-heading"
		>
			<h2 id="adauga-heading" class="text-tg-hint pb-2 text-sm font-semibold">
				Adaugă departament
			</h2>
			<form
				class="flex flex-col gap-2"
				onsubmit={(e) => {
					e.preventDefault();
					addDepartment();
				}}
			>
				<label class="text-hint flex flex-col gap-1 text-xs">
					Nume departament
					<input
						type="text"
						placeholder="ex: Dezvoltare"
						bind:value={newName}
						maxlength={100}
						disabled={creating}
						autocomplete="off"
					/>
				</label>
				<button type="submit" disabled={creating || !newName.trim()}>
					{creating ? 'Se adaugă…' : 'Adaugă'}
				</button>
			</form>
		</section>
	{/if}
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
			<li class="border-tg-separator border-b">
				<a
					class="text-tg-text flex items-baseline justify-between gap-2 py-3 no-underline"
					href={resolve(`/departamente/${d.id}`)}
				>
					<strong>{d.name}</strong>
					<span class="text-hint flex items-baseline gap-1 text-xs">
						{d.memberIds.length}
						{d.memberIds.length === 1 ? 'membru' : 'membri'}
						<span aria-hidden="true">›</span>
					</span>
				</a>
			</li>
		{/each}
	</ul>
{/if}
