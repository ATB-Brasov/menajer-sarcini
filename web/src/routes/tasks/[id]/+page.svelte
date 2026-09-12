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
{:else}
	<h1>#{task.id} {task.title}</h1>

	<p>
		<span class="badge {task.status}">{STATUS_LABELS[task.status]}</span>
		<span class="pts muted">{task.points} puncte</span>
	</p>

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
</style>
