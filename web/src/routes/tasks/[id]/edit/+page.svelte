<script lang="ts">
	import { resolve } from '$app/paths';
	import { goto, invalidateAll } from '$app/navigation';
	import { api, isAdmin } from '$lib/api';
	import { haptic } from '$lib/telegram';

	let { data } = $props();

	let task = $derived(data.task);
	let me = $derived(data.volunteer);
	let busy = $state(false);
	let error = $state<string | null>(null);

	// datetime-local needs 'YYYY-MM-DDTHH:mm' in local time
	const toLocalInput = (iso: string | null) =>
		iso ? new Date(iso).toISOString().slice(0, 16) : '';

	let editTitle = $state('');
	let editDescription = $state('');
	let editPoints = $state(1);
	let editDeadline = $state('');
	// Seed the fields once, when the task first arrives.
	let seeded = $state(false);
	$effect(() => {
		if (!seeded && task) {
			seeded = true;
			editTitle = task.title;
			editDescription = task.description ?? '';
			editPoints = task.points;
			editDeadline = toLocalInput(task.deadline);
		}
	});

	const canEdit = $derived(me !== null && isAdmin(me.role));

	async function saveEdit() {
		if (!task || !editTitle.trim() || busy) return;
		busy = true;
		error = null;
		try {
			await api.updateTask(task.id, {
				title: editTitle.trim(),
				description: editDescription.trim() || null,
				points: editPoints,
				deadline: editDeadline ? new Date(editDeadline).toISOString() : null
			});
			haptic('success');
			await invalidateAll();
			await goto(resolve(`/tasks/${task.id}`));
		} catch (e) {
			haptic('error');
			error = e instanceof Error ? e.message : String(e);
		} finally {
			busy = false;
		}
	}

	function back() {
		void goto(resolve(task ? `/tasks/${task.id}` : '/'));
	}
</script>

<a class="text-tg-link inline-block pb-1 no-underline" href={resolve('/')}>← înapoi</a>

{#if !task}
	<p>Sarcina nu există.</p>
{:else if !canEdit}
	<p class="text-hint">Doar administratorii pot edita sarcini.</p>
{:else}
	<h1 class="pt-2 pb-3 text-xl font-bold">Editează sarcina #{task.id}</h1>
	<form
		class="flex flex-col gap-3"
		onsubmit={(e) => {
			e.preventDefault();
			saveEdit();
		}}
	>
		<label class="text-hint flex flex-col gap-1 text-sm">
			Titlu
			<input class="text-base" type="text" bind:value={editTitle} maxlength={200} required />
		</label>
		<label class="text-hint flex flex-col gap-1 text-sm">
			Descriere
			<textarea class="text-base" bind:value={editDescription} rows={5} maxlength={4000}></textarea>
		</label>
		<label class="text-hint flex flex-col gap-1 text-sm">
			Puncte
			<input class="text-base" type="number" bind:value={editPoints} min={1} max={1000} />
		</label>
		<label class="text-hint flex flex-col gap-1 text-sm">
			Termen
			<input class="text-base" type="datetime-local" bind:value={editDeadline} />
		</label>
		{#if error}
			<p class="text-danger">{error}</p>
		{/if}
		<div class="flex gap-2">
			<button type="button" class="flex-1 bg-tg-secondary text-tg-danger" onclick={back}>
				Renunță
			</button>
			<button type="submit" class="flex-1" disabled={busy || !editTitle.trim()}>
				{busy ? 'Se salvează…' : 'Salvează'}
			</button>
		</div>
	</form>
{/if}
