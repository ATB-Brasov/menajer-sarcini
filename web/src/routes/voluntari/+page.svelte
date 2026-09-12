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

<a class="back" href={resolve('/')}>← înapoi</a>
<h1>Voluntari</h1>

{#if error}
	<p class="error">{error}</p>
{/if}

{#if loading}
	<p class="muted">Se încarcă…</p>
{:else if volunteers.length === 0}
	<p class="muted">Nu există voluntari încă.</p>
{:else}
	<ul>
		{#each volunteers as v (v.telegramId)}
			{@const name = volunteerName(v)}
			{@const handle = v.username ? `@${v.username}` : `#${v.telegramId}`}
			<li>
				<div class="who">
					<strong>{name}</strong>
					<span class="muted handle">{handle}</span>
				</div>
				<span class="role {v.role}">{ROLE_LABELS[v.role]}</span>
				<span class="pts muted">{v.points} pts</span>

				{#if canManage && v.telegramId !== me?.telegramId}
					<div class="controls">
						{#if v.role === 'volunteer'}
							<button onclick={() => setRole(v, 'admin')} disabled={busyId !== null}>
								Promovează
							</button>
						{:else if v.role === 'admin'}
							<button onclick={() => setRole(v, 'volunteer')} disabled={busyId !== null}>
								Retrogradează
							</button>
						{/if}
					</div>
				{/if}
			</li>
		{/each}
	</ul>
{/if}

<style>
	h1 {
		font-size: 1.3rem;
	}
	.back {
		display: inline-block;
		margin-bottom: 0.5rem;
		text-decoration: none;
	}
	ul {
		list-style: none;
		padding: 0;
	}
	li {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		padding: 0.6rem 0;
		border-bottom: 1px solid var(--tg-separator);
		flex-wrap: wrap;
	}
	.who {
		flex: 1;
		min-width: 8rem;
	}
	.handle {
		font-size: 0.8rem;
		display: block;
	}
	.pts {
		font-size: 0.85rem;
	}
	.controls button {
		font-size: 0.8rem;
		padding: 0.3rem 0.6rem;
	}
</style>
