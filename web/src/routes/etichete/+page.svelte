<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { api, type TagStats } from '$lib/api';
	import type { NotificationOverride } from '$lib/types';
	import { haptic } from '$lib/telegram';

	let { data } = $props();

	let tags = $derived(data.tags);
	let scopes = $derived(data.scopes);
	let overrides = $derived(data.myOverrides as NotificationOverride[]);
	let error = $state<string | null>(null);
	let busy = $state(false);

	// --- create (shown only when the engine grants a scope) ---
	let newName = $state('');
	let newScope = $state('');

	$effect(() => {
		if (scopes.length > 0 && !newScope) newScope = scopes[0].value;
	});

	const modeFor = (tagId: number): string =>
		overrides.find((o) => o.scopeKind === 'tag' && o.scopeId === tagId)?.mode ?? '';

	const scopeLabel = (t: TagStats): string => {
		if (t.scopeKind === 'global') return 'global';
		const kind = t.scopeKind === 'department' ? 'departament' : 'proiect';
		return `${kind}: «${t.scopeName ?? `#${t.scopeId}`}»`;
	};

	/** Follow/unfollow = the §9 override at mode all / clear (D4). */
	async function changeFollow(name: string, value: string): Promise<void> {
		if (busy) return;
		busy = true;
		error = null;
		try {
			overrides = value
				? await api.setNotificationOverride(
						{ scopeKind: 'tag', tag: name },
						value as 'all' | 'none'
					)
				: await api.clearNotificationOverride({ scopeKind: 'tag', tag: name });
			haptic('success');
			// follower counts live in the server load — refresh them
			await invalidateAll();
		} catch (e) {
			haptic('error');
			error = e instanceof Error ? e.message : String(e);
		} finally {
			busy = false;
		}
	}

	async function createTag(): Promise<void> {
		const name = newName.trim();
		if (!name || busy || !newScope) return;
		const [kind, idStr] = newScope.split(':');
		busy = true;
		error = null;
		try {
			await api.createTag({
				name,
				scopeKind: kind as 'global' | 'department' | 'project',
				...(idStr ? { scopeId: Number(idStr) } : {})
			});
			haptic('success');
			newName = '';
			await invalidateAll(); // reload stats + scopes
		} catch (e) {
			haptic('error');
			error = e instanceof Error ? e.message : String(e);
		} finally {
			busy = false;
		}
	}
</script>

<h1 class="pt-2 pb-3 text-xl font-bold">Etichete</h1>

<p class="text-hint pb-3 text-sm">
	Urmărește o etichetă ca să primești sarcinile care o poartă la orice importanță; „Fără" le
	silențează. Etichetele cu scop sunt create de administratorii acelui scop.
</p>

{#if error}
	<p class="text-danger">{error}</p>
{/if}

{#if scopes.length > 0}
	<div class="bg-tg-section mb-4 rounded-lg p-3">
		<h2 class="text-tg-hint pb-2 text-sm font-semibold">Creează etichetă</h2>
		<div class="flex flex-col gap-2 sm:flex-row">
			<input
				class="min-w-0 flex-1"
				type="text"
				list="registry-names"
				placeholder="Nume (ex: #drumeție)"
				bind:value={newName}
				maxlength={100}
			/>
			<select class="sm:w-56" bind:value={newScope}>
				{#each scopes as s (s.value)}
					<option value={s.value}>{s.label}</option>
				{/each}
			</select>
			<button type="button" disabled={busy || !newName.trim()} onclick={createTag}>
				{busy ? 'Se creează…' : 'Creează'}
			</button>
		</div>
	</div>
{/if}

{#if tags.length === 0}
	<p class="text-hint">Nicio etichetă înregistrată.</p>
{:else}
	<ul>
		{#each tags as t (t.id)}
			<li class="border-tg-separator flex items-center justify-between gap-2 border-b py-2 text-sm">
				<span class="min-w-0">
					<span class="font-medium">#{t.name}</span>
					<span class="text-hint block text-xs">
						{scopeLabel(t)} · {t.followers}
						{t.followers === 1 ? 'urmăritor' : 'urmăritori'}
					</span>
				</span>
				<select
					class="w-32 shrink-0 text-sm"
					value={modeFor(t.id)}
					disabled={busy}
					onchange={(e) => changeFollow(t.name, e.currentTarget.value)}
				>
					<option value="">Implicit</option>
					<option value="all">Toate</option>
					<option value="none">Fără</option>
				</select>
			</li>
		{/each}
	</ul>
{/if}

<datalist id="registry-names">
	{#each tags as t (t.id)}
		<option value={t.name}></option>
	{/each}
</datalist>
