<script lang="ts">
	import { resolve } from '$app/paths';
	import {
		api,
		STATUS_LABELS,
		volunteerName,
		isAdmin,
		formatDate,
		type TaskWithNotes,
		type Volunteer
	} from '$lib/api';
	import { haptic } from '$lib/telegram';

	let { data } = $props();

	let task = $derived<TaskWithNotes | null>(data.task);
	let me = $state<Volunteer | null>(null);
	let names = $state<Map<number, string>>(new Map());
	let error = $state<string | null>(null);
	let busy = $state(false);
	let noteText = $state('');

	function displayName(id: number | null): string {
		if (id === null) return '—';
		return names.get(id) ?? `#${id}`;
	}

	const canCancel = $derived(
		task !== null &&
			task.status === 'working' &&
			me !== null &&
			(isAdmin(me.role) || task.assigneeId === me.telegramId)
	);

	async function reload(id: number) {
		try {
			task = await api.getTask(id);
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
		}
	}

	async function act(fn: () => Promise<unknown>) {
		if (busy || !task) return;
		busy = true;
		error = null;
		try {
			await fn();
			haptic('success');
			await reload(task.id);
		} catch (e) {
			haptic('error');
			error = e instanceof Error ? e.message : String(e);
		} finally {
			busy = false;
		}
	}

	const accept = () => act(() => api.acceptTask(task!.id));
	const finish = () => act(() => api.finishTask(task!.id));
	const cancel = () => act(() => api.cancelTask(task!.id));

	// --- admin edit form ---
	let editing = $state(false);
	let editTitle = $state('');
	let editDescription = $state('');
	let editPoints = $state(1);
	let editDeadline = $state('');

	const canEdit = $derived(me !== null && isAdmin(me.role));

	function startEdit() {
		if (!task) return;
		editTitle = task.title;
		editDescription = task.description ?? '';
		editPoints = task.points;
		// datetime-local needs 'YYYY-MM-DDTHH:mm' in local time
		editDeadline = task.deadline ? new Date(task.deadline).toISOString().slice(0, 16) : '';
		editing = true;
	}

	async function saveEdit() {
		if (!task || !editTitle.trim()) return;
		await act(() =>
			api.updateTask(task!.id, {
				title: editTitle.trim(),
				description: editDescription.trim() || null,
				points: editPoints,
				deadline: editDeadline ? new Date(editDeadline).toISOString() : null
			})
		);
		editing = false;
	}

	async function addNote() {
		if (!noteText.trim() || !task) return;
		await act(async () => {
			await api.addNote(task!.id, noteText.trim());
			noteText = '';
		});
	}

	api
		.me()
		.then((v) => (me = v))
		.catch(() => (me = null));
	api
		.listVolunteers()
		.then((vs) => (names = new Map(vs.map((v) => [v.telegramId, volunteerName(v)]))))
		.catch(() => {});
</script>

<a class="text-tg-link inline-block pb-1 no-underline" href={resolve('/')}>← înapoi</a>

{#if !task}
	<p>Sarcina nu există.</p>
{:else if editing}
	<h1 class="pt-2 pb-3 text-xl font-bold">Editează sarcina #{task.id}</h1>
	<form class="flex flex-col gap-3" onsubmit={(e) => e.preventDefault()}>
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
			<button
				type="button"
				class="flex-1 bg-tg-secondary text-tg-danger"
				onclick={() => (editing = false)}
			>
				Renunță
			</button>
			<button type="button" class="flex-1" onclick={saveEdit} disabled={busy || !editTitle.trim()}>
				Salvează
			</button>
		</div>
	</form>
{:else}
	<h1 class="pt-2 pb-1 text-xl font-bold">#{task.id} {task.title}</h1>

	<p class="pb-2 text-sm">
		<span
			class="badge {task.status === 'working'
				? 'badge-working'
				: task.status === 'finished'
					? 'badge-finished'
					: task.status === 'canceled'
						? 'badge-canceled'
						: ''}">{STATUS_LABELS[task.status]}</span
		>
		<span class="text-hint">· {task.points} puncte</span>
		{#if canEdit}
			· <button class="text-tg-link bg-transparent p-0 text-sm" onclick={startEdit}>editează</button
			>
		{/if}
	</p>

	{#if task.description}
		<p class="bg-tg-section mb-3 rounded-lg p-3 whitespace-pre-wrap">{task.description}</p>
	{/if}

	<dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 pb-3 text-sm">
		<dt class="text-hint">Responsabil</dt>
		<dd>{displayName(task.assigneeId)}</dd>
		<dt class="text-hint">Termen</dt>
		<dd>{formatDate(task.deadline)}</dd>
		<dt class="text-hint">Început</dt>
		<dd>{formatDate(task.startedAt)}</dd>
		<dt class="text-hint">Sfîrșit</dt>
		<dd>{formatDate(task.finishedAt)}</dd>
	</dl>

	{#if error}
		<p class="text-danger">{error}</p>
	{/if}

	{#if task.status === 'idle'}
		<button class="my-2 w-full py-3" onclick={accept} disabled={busy}>Acceptă sarcina</button>
	{:else if task.status === 'working'}
		<button class="my-2 w-full py-3" onclick={finish} disabled={busy}>Terminată ✓</button>
		{#if canCancel}
			<button
				class="bg-tg-secondary text-tg-danger mb-4 w-full py-3"
				onclick={cancel}
				disabled={busy}
			>
				Anulează
			</button>
		{/if}
	{/if}

	<h2 class="text-tg-hint pt-2 pb-2 text-base font-semibold">Comentarii</h2>
	<form
		class="mb-4 flex gap-2"
		onsubmit={(e) => {
			e.preventDefault();
			addNote();
		}}
	>
		<input
			class="min-w-0 flex-1"
			type="text"
			placeholder="Adaugă un comentariu…"
			bind:value={noteText}
			maxlength={2000}
		/>
		<button type="submit" disabled={busy || !noteText.trim()}>Trimite</button>
	</form>

	{#if task.notes.length === 0}
		<p class="text-hint">Niciun comentariu.</p>
	{:else}
		<ul>
			{#each task.notes as note (note.id)}
				<li class="border-tg-separator border-b py-2 text-sm">
					<span class="text-hint">{note.authorId ? displayName(note.authorId) : 'anonim'}:</span>
					{note.text}
				</li>
			{/each}
		</ul>
	{/if}
{/if}
