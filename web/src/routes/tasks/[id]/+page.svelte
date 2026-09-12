<script lang="ts">
	import { resolve } from '$app/paths';
	import {
		api,
		STATUS_LABELS,
		volunteerName,
		isAdmin,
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

<a class="back" href={resolve('/')}>← înapoi</a>

{#if !task}
	<p>Sarcina nu există.</p>
{:else if editing}
	<h1>Editează sarcina #{task.id}</h1>
	<form class="edit" onsubmit={(e) => e.preventDefault()}>
		<label>
			Titlu
			<input type="text" bind:value={editTitle} maxlength={200} required />
		</label>
		<label>
			Descriere
			<textarea bind:value={editDescription} rows={5} maxlength={4000}></textarea>
		</label>
		<label>
			Puncte
			<input type="number" bind:value={editPoints} min={1} max={1000} />
		</label>
		<label>
			Termen
			<input type="datetime-local" bind:value={editDeadline} />
		</label>
		{#if error}
			<p class="error">{error}</p>
		{/if}
		<div class="edit-actions">
			<button type="button" class="action secondary" onclick={() => (editing = false)}>
				Renunță
			</button>
			<button type="button" class="action" onclick={saveEdit} disabled={busy || !editTitle.trim()}>
				Salvează
			</button>
		</div>
	</form>
{:else}
	<h1>#{task.id} {task.title}</h1>

	<p>
		<span class="badge {task.status}">{STATUS_LABELS[task.status]}</span>
		<span class="pts muted">{task.points} puncte</span>
		{#if canEdit}
			· <button class="linklike" onclick={startEdit}>editează</button>
		{/if}
	</p>

	{#if task.description}
		<p class="description">{task.description}</p>
	{/if}

	<dl>
		<dt class="muted">Responsabil</dt>
		<dd>{displayName(task.assigneeId)}</dd>
		<dt class="muted">Termen</dt>
		<dd>{task.deadline ?? '—'}</dd>
		<dt class="muted">Început</dt>
		<dd>{task.startedAt ?? '—'}</dd>
		<dt class="muted">Sfîrșit</dt>
		<dd>{task.finishedAt ?? '—'}</dd>
	</dl>

	{#if error}
		<p class="error">{error}</p>
	{/if}

	{#if task.status === 'idle'}
		<button class="action" onclick={accept} disabled={busy}>Acceptă sarcina</button>
	{:else if task.status === 'working'}
		<button class="action" onclick={finish} disabled={busy}>Terminată ✓</button>
		{#if canCancel}
			<button class="action secondary" onclick={cancel} disabled={busy}>Anulează</button>
		{/if}
	{/if}

	<h2>Comentarii</h2>
	<form
		onsubmit={(e) => {
			e.preventDefault();
			addNote();
		}}
	>
		<input type="text" placeholder="Adaugă un comentariu…" bind:value={noteText} maxlength={2000} />
		<button type="submit" disabled={busy || !noteText.trim()}>Trimite</button>
	</form>

	{#if task.notes.length === 0}
		<p class="muted">Niciun comentariu.</p>
	{:else}
		<ul>
			{#each task.notes as note (note.id)}
				<li>
					<span class="muted">{note.authorId ? displayName(note.authorId) : 'anonim'}:</span>
					{note.text}
				</li>
			{/each}
		</ul>
	{/if}
{/if}

<style>
	h1 {
		font-size: 1.25rem;
	}
	h2 {
		font-size: 1.05rem;
		color: var(--tg-section-header-text);
	}
	.back {
		display: inline-block;
		margin-bottom: 0.5rem;
		text-decoration: none;
	}
	dl {
		display: grid;
		grid-template-columns: auto 1fr;
		gap: 0.25rem 1rem;
	}
	dd {
		margin: 0;
	}
	.action {
		width: 100%;
		padding: 0.7rem;
		font-size: 1rem;
		margin: 0.5rem 0 0;
	}
	.action.secondary {
		background: var(--tg-secondary-bg);
		color: var(--tg-destructive-text, #e15b64);
		margin-bottom: 1rem;
	}
	form {
		display: flex;
		gap: 0.5rem;
		margin-bottom: 1rem;
	}
	input {
		flex: 1;
	}
	ul {
		list-style: none;
		padding: 0;
	}
	li {
		padding: 0.4rem 0;
		border-bottom: 1px solid var(--tg-separator);
	}
	.pts {
		font-size: 0.85rem;
	}
	.description {
		white-space: pre-wrap;
		background: var(--tg-section-bg, var(--tg-secondary-bg));
		border-radius: 8px;
		padding: 0.7rem;
	}
	.linklike {
		background: none;
		border: none;
		color: var(--tg-link);
		font: inherit;
		font-size: 0.85rem;
		padding: 0;
		cursor: pointer;
	}
	form.edit {
		display: flex;
		flex-direction: column;
		gap: 0.7rem;
	}
	form.edit label {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
		font-size: 0.85rem;
		color: var(--tg-hint);
	}
	form.edit input,
	form.edit textarea {
		font-size: 1rem;
		color: var(--tg-text);
		background: var(--tg-section-bg, var(--tg-secondary-bg));
		border: 1px solid var(--tg-separator);
		border-radius: 8px;
		padding: 0.5rem;
	}
	.edit-actions {
		display: flex;
		gap: 0.5rem;
	}
	.edit-actions .action {
		flex: 1;
	}
</style>
