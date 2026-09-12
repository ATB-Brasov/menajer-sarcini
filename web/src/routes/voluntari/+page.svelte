<script lang="ts">
	import { resolve } from '$app/paths';
	import { invalidateAll } from '$app/navigation';
	import {
		api,
		ROLE_LABELS,
		volunteerName,
		isAdmin,
		type Volunteer,
		type VolunteerRole
	} from '$lib/api';
	import { haptic } from '$lib/telegram';

	let { data } = $props();

	// Roster is rendered server-side (see +page.server.ts).
	let volunteers = $derived(data.volunteers);
	let me = $derived(data.volunteer);
	let error = $state<string | null>(null);
	let busyId = $state<number | null>(null);

	const canManage = $derived(me !== null && isAdmin(me.role));

	function identity(v: Volunteer): string {
		if (v.username) return `@${v.username}`;
		if (v.email) return v.email;
		return `#${v.id}`;
	}

	async function setRole(v: Volunteer, role: VolunteerRole) {
		if (busyId !== null) return;
		busyId = v.id;
		error = null;
		try {
			await api.setRole(v.id, role);
			haptic('success');
			await invalidateAll();
		} catch (e) {
			haptic('error');
			error = e instanceof Error ? e.message : String(e);
		} finally {
			busyId = null;
		}
	}

	async function toggleActive(v: Volunteer) {
		if (busyId !== null) return;
		busyId = v.id;
		error = null;
		try {
			await api.setActive(v.id, !v.active);
			haptic('success');
			await invalidateAll();
		} catch (e) {
			haptic('error');
			error = e instanceof Error ? e.message : String(e);
		} finally {
			busyId = null;
		}
	}

	// --- admin: create account ---
	let newEmail = $state('');
	let newFirstName = $state('');
	let newLastName = $state('');
	let creating = $state(false);
	let createdTempPassword = $state<string | null>(null);

	async function createAccount() {
		if (creating || !newEmail.trim()) return;
		creating = true;
		error = null;
		createdTempPassword = null;
		try {
			const result = await api.createAccount({
				email: newEmail.trim(),
				firstName: newFirstName.trim() || undefined,
				lastName: newLastName.trim() || undefined
			});
			createdTempPassword = result.tempPassword;
			newEmail = '';
			newFirstName = '';
			newLastName = '';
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

<a class="text-tg-link inline-block pb-1 no-underline" href={resolve('/')}>← înapoi</a>

<h1 class="pt-2 pb-3 text-xl font-bold">Voluntari</h1>

{#if error}
	<p class="text-danger">{error}</p>
{/if}

{#if canManage}
	<div class="bg-tg-section mb-4 rounded-lg p-3">
		<h2 class="text-tg-hint pb-2 text-sm font-semibold">Cont nou</h2>
		<div class="flex flex-col gap-2">
			<input
				type="text"
				placeholder="Adresă email"
				bind:value={newEmail}
				maxlength={200}
				autocomplete="off"
			/>
			<div class="flex gap-2">
				<input
					class="min-w-0 flex-1"
					type="text"
					placeholder="Prenume"
					bind:value={newFirstName}
					maxlength={100}
				/>
				<input
					class="min-w-0 flex-1"
					type="text"
					placeholder="Nume"
					bind:value={newLastName}
					maxlength={100}
				/>
			</div>
			<button type="button" onclick={createAccount} disabled={creating || !newEmail.trim()}>
				{creating ? 'Se creează…' : 'Creează cont'}
			</button>
		</div>
		{#if createdTempPassword}
			<p class="mt-2 text-sm">
				<span class="text-tg-success">Cont creat.</span> Parola temporară (afișată o singură dată):
			</p>
			<code class="block break-all rounded-md border border-tg-separator p-2"
				>{createdTempPassword}</code
			>
			<p class="text-hint mt-1 text-xs">Membrul își schimbă parola la prima autentificare.</p>
		{/if}
	</div>
{/if}

{#if volunteers.length === 0}
	<p class="text-hint">Nu există voluntari încă.</p>
{:else}
	<ul>
		{#each volunteers as v (v.id)}
			{@const name = volunteerName(v)}
			{@const handle = identity(v)}
			<li class="border-tg-separator flex flex-wrap items-center gap-x-2 gap-y-1 border-b py-3">
				<div class="min-w-32 flex-1">
					<strong>{name}{v.active ? '' : ' (inactiv)'}</strong>
					<span class="text-hint block text-xs">{handle} · #{v.id}</span>
				</div>
				<span
					class="text-sm {v.role === 'owner'
						? 'text-tg-accent font-semibold'
						: v.role === 'admin'
							? 'text-tg-link'
							: 'text-hint'}">{ROLE_LABELS[v.role]}</span
				>
				<span class="text-hint w-14 text-right text-xs">{v.points} pts</span>

				{#if canManage && v.id !== me?.id}
					<div class="flex w-full flex-wrap gap-2 pt-1">
						{#if v.role === 'volunteer'}
							<button
								class="bg-tg-secondary text-tg-text text-xs"
								onclick={() => setRole(v, 'admin')}
								disabled={busyId !== null}
							>
								Promovează
							</button>
						{:else if v.role === 'admin'}
							<button
								class="bg-tg-secondary text-tg-danger text-xs"
								onclick={() => setRole(v, 'volunteer')}
								disabled={busyId !== null}
							>
								Retrogradează
							</button>
						{/if}
						{#if v.role !== 'owner'}
							<button
								class="bg-tg-secondary text-xs {v.active ? 'text-tg-danger' : 'text-tg-success'}"
								onclick={() => toggleActive(v)}
								disabled={busyId !== null}
							>
								{v.active ? 'Dezactivează' : 'Activează'}
							</button>
						{/if}
					</div>
				{/if}
			</li>
		{/each}
	</ul>
{/if}
