<script lang="ts">
	import { resolve } from '$app/paths';
	import {
		api,
		ROLE_LABELS,
		volunteerName,
		isAdmin,
		type Volunteer,
		type VolunteerRole
	} from '$lib/api';
	import { haptic } from '$lib/telegram';

	let volunteers = $state<Volunteer[]>([]);
	let me = $state<Volunteer | null>(null);
	let error = $state<string | null>(null);
	let loading = $state(true);
	let busyId = $state<number | null>(null);

	const canManage = $derived(me !== null && isAdmin(me.role));

	async function load() {
		loading = true;
		error = null;
		try {
			[volunteers, me] = await Promise.all([api.listVolunteers(), api.me().catch(() => null)]);
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
		} finally {
			loading = false;
		}
	}

	async function setRole(v: Volunteer, role: VolunteerRole) {
		if (busyId !== null) return;
		busyId = v.telegramId;
		error = null;
		try {
			await api.setRole(v.telegramId, role);
			haptic('success');
			await load();
		} catch (e) {
			haptic('error');
			error = e instanceof Error ? e.message : String(e);
		} finally {
			busyId = null;
		}
	}

	load();
</script>

<a class="text-tg-link inline-block pb-1 no-underline" href={resolve('/')}>← înapoi</a>

<h1 class="pt-2 pb-3 text-xl font-bold">Voluntari</h1>

{#if error}
	<p class="text-danger">{error}</p>
{/if}

{#if loading}
	<p class="text-hint">Se încarcă…</p>
{:else if volunteers.length === 0}
	<p class="text-hint">Nu există voluntari încă.</p>
{:else}
	<ul>
		{#each volunteers as v (v.telegramId)}
			{@const name = volunteerName(v)}
			{@const handle = v.username ? `@${v.username}` : `#${v.telegramId}`}
			<li class="border-tg-separator flex flex-wrap items-center gap-x-2 gap-y-1 border-b py-3">
				<div class="min-w-32 flex-1">
					<strong>{name}</strong>
					<span class="text-hint block text-xs">{handle}</span>
				</div>
				<span
					class="text-sm {v.role === 'owner'
						? 'text-tg-accent font-semibold'
						: v.role === 'admin'
							? 'text-tg-link'
							: 'text-hint'}">{ROLE_LABELS[v.role]}</span
				>
				<span class="text-hint w-14 text-right text-xs">{v.points} pts</span>

				{#if canManage && v.telegramId !== me?.telegramId}
					<div class="flex w-full gap-2 pt-1">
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
					</div>
				{/if}
			</li>
		{/each}
	</ul>
{/if}
