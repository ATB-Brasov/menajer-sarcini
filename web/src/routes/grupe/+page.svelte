<script lang="ts">
	import { resolve } from '$app/paths';
	import { invalidateAll } from '$app/navigation';
	import { onMount } from 'svelte';
	import { api, isAdmin, type Group, type Department } from '$lib/api';
	import type { ProjectSummary } from '$lib/types';
	import { haptic } from '$lib/telegram';

	let { data } = $props();

	let groups = $derived(data.groups);
	let me = $derived(data.volunteer);
	let error = $state<string | null>(null);
	let busy = $state(false);

	const canManage = $derived(me !== null && isAdmin(me.role));

	// Active projects + departments for the pickers in the edit form.
	let projects = $state<ProjectSummary[]>([]);
	let departments = $state<Department[]>([]);
	onMount(async () => {
		try {
			projects = (await api.listProjects()).filter((p) => p.status === 'active');
		} catch {
			projects = [];
		}
		try {
			departments = await api.listDepartments();
		} catch {
			departments = [];
		}
	});

	// --- editing a group's defaults ---
	let editingId = $state<number | null>(null);
	let editDepartment = $state('');
	let editTags = $state('');
	let editProjectId = $state('');
	// Level binding (§10) as "kind:id" — "org:1" = organisation (default).
	let editLink = $state('org:1');

	function startEdit(g: Group) {
		editDepartment = g.department ?? '';
		editTags = g.defaultTags ?? '';
		editProjectId = g.defaultProjectId !== null ? String(g.defaultProjectId) : '';
		editLink = `${g.linkKind}:${g.linkId}`;
		editingId = g.id;
	}

	async function saveEdit(g: Group) {
		busy = true;
		error = null;
		try {
			const currentProject = g.defaultProjectId !== null ? String(g.defaultProjectId) : '';
			const currentLink = `${g.linkKind}:${g.linkId}`;
			const [linkKind, linkIdStr] = editLink.split(':') as [Group['linkKind'], string];
			await api.updateGroup(g.id, {
				department: editDepartment.trim() || null,
				defaultTags: editTags.trim() || null,
				// Unchanged values aren't resent (an archived project link or
				// default would be rejected on unrelated edits).
				defaultProjectId:
					editProjectId === currentProject
						? undefined
						: editProjectId
							? Number(editProjectId)
							: null,
				...(editLink === currentLink
					? {}
					: { linkKind, linkId: linkKind === 'org' ? null : Number(linkIdStr) })
			});
			haptic('success');
			editingId = null;
			await invalidateAll();
		} catch (e) {
			haptic('error');
			error = e instanceof Error ? e.message : String(e);
		} finally {
			busy = false;
		}
	}

	/** Human label of a group's level binding (hidden for plain org chats). */
	function linkLabel(g: Group): string | null {
		if (g.linkKind === 'org') return null;
		if (g.linkKind === 'department') {
			const d = departments.find((x) => x.id === g.linkId);
			return `legat la: «${d?.name ?? `#${g.linkId}`}»`;
		}
		const p = projects.find((x) => x.id === g.linkId);
		return `legat la: «${p?.title ?? `#${g.linkId}`}»`;
	}

	// --- admin: register a group manually ---
	let newChatId = $state('');
	let newTitle = $state('');
	let creating = $state(false);

	async function addGroup() {
		const chatId = Number(newChatId.trim());
		if (creating || !Number.isInteger(chatId) || chatId === 0) return;
		creating = true;
		error = null;
		try {
			await api.createGroup(chatId, newTitle.trim() || undefined);
			newChatId = '';
			newTitle = '';
			haptic('success');
			await invalidateAll();
		} catch (e) {
			haptic('error');
			error = e instanceof Error ? e.message : String(e);
		} finally {
			creating = false;
		}
	}

	// --- roster details ---
	let openId = $state<number | null>(null);
	let roster = $state<
		{ userId: number; firstName: string | null; username: string | null; status: string }[]
	>([]);
	let rosterBusy = $state(false);

	async function toggleRoster(g: Group) {
		if (openId === g.id) {
			openId = null;
			return;
		}
		openId = g.id;
		rosterBusy = true;
		error = null;
		try {
			roster = await api.groupMembers(g.id);
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
		} finally {
			rosterBusy = false;
		}
	}
</script>

<h1 class="pt-2 pb-3 text-xl font-bold">Grupuri</h1>

<p class="text-hint pb-3 text-sm">
	Grupurile se înregistrează cu /setgrup în Telegram sau de aici, de administratori.
	<a class="text-tg-link" href={resolve('/sarcini')}>Vezi toate sarcinile →</a>
</p>

{#if error}
	<p class="text-danger">{error}</p>
{/if}

{#if canManage}
	<div class="bg-tg-section mb-4 rounded-lg p-3">
		<h2 class="text-tg-hint pb-2 text-sm font-semibold">Adaugă grup</h2>
		<div class="flex flex-col gap-2">
			<input
				type="number"
				placeholder="Chat ID (negativ pentru grupuri)"
				bind:value={newChatId}
				autocomplete="off"
			/>
			<input type="text" placeholder="Nume (opțional)" bind:value={newTitle} maxlength={200} />
			<button
				type="button"
				onclick={addGroup}
				disabled={creating ||
					!Number.isInteger(Number(newChatId.trim())) ||
					Number(newChatId.trim()) === 0}
			>
				{creating ? 'Se adaugă…' : 'Adaugă'}
			</button>
		</div>
	</div>
{/if}

{#if groups.length === 0}
	<p class="text-hint">Niciun grup înregistrat.</p>
{:else}
	<ul>
		{#each groups as g (g.id)}
			<li class="border-tg-separator border-b py-3">
				<button
					class="text-tg-link w-full bg-transparent p-0 text-left"
					onclick={() => toggleRoster(g)}
				>
					<strong>{g.title ?? `#${g.chatId}`}</strong>
					<span class="text-hint block text-xs"
						>#{g.id} · chat {g.chatId} · {g.memberCount} membri urmăriți</span
					>
				</button>

				{#if g.department || g.defaultTags || g.defaultProjectId !== null || linkLabel(g)}
					<div class="text-hint pt-1 text-xs">
						{#if g.department}departament: {g.department}{/if}
						{#if g.department && g.defaultTags}
							·
						{/if}
						{#if g.defaultTags}taguri: {g.defaultTags}{/if}
						{#if (g.department || g.defaultTags) && g.defaultProjectId !== null}
							·
						{/if}
						{#if g.defaultProjectId !== null}
							proiect: «{g.defaultProjectTitle ?? `#${g.defaultProjectId}`}»
						{/if}
						{#if (g.department || g.defaultTags || g.defaultProjectId !== null) && linkLabel(g)}
							·
						{/if}
						{#if linkLabel(g)}{linkLabel(g)}{/if}
					</div>
				{/if}

				{#if editingId === g.id}
					<div class="flex flex-col gap-2 pt-2">
						<label class="text-hint text-xs">
							Nivel legat (Robotyaga §10)
							<select bind:value={editLink}>
								<option value="org:1">Organizație (implicit)</option>
								{#each departments as d (d.id)}
									<option value="department:{d.id}">Departament: {d.name}</option>
								{/each}
								{#each projects as p (p.id)}
									<option value="project:{p.id}">Proiect: {p.title}</option>
								{/each}
								<!-- Keep a linked-but-now-unlisted target selectable (archived/removed). -->
								{#if editLink.startsWith('department:') && !departments.some((d) => `department:${d.id}` === editLink)}
									<option value={editLink}>Departament: #{editLink.split(':')[1]} (dispărut)</option
									>
								{/if}
								{#if editLink.startsWith('project:') && !projects.some((p) => `project:${p.id}` === editLink)}
									<option value={editLink}>Proiect: #{editLink.split(':')[1]} (arhivat)</option>
								{/if}
							</select>
						</label>
						<input
							type="text"
							placeholder="Departament"
							bind:value={editDepartment}
							maxlength={200}
						/>
						<input
							type="text"
							placeholder="Taguri implicite (ex: urgenta, munca)"
							bind:value={editTags}
							maxlength={500}
						/>
						<!-- Inert unless the chat is bound to the organisation. -->
						{#if editLink.startsWith('org:')}
							<label class="text-hint text-xs">
								Proiect implicit (opțional)
								<select bind:value={editProjectId}>
									<option value="">— fără proiect —</option>
									{#each projects as p (p.id)}
										<option value={String(p.id)}>{p.title}</option>
									{/each}
									<!-- Keep the current value selectable even if it got archived. -->
									{#if editProjectId && !projects.some((p) => String(p.id) === editProjectId)}
										<option value={editProjectId}>
											{editingId !== null
												? (groups.find((x) => x.id === editingId)?.defaultProjectTitle ??
													`#${editProjectId}`)
												: `#${editProjectId}`}
											(arhivat)
										</option>
									{/if}
								</select>
							</label>
						{/if}
						<div class="flex gap-2">
							<button
								type="button"
								class="flex-1 bg-tg-secondary text-tg-danger"
								onclick={() => (editingId = null)}
							>
								Renunță
							</button>
							<button type="button" class="flex-1" onclick={() => saveEdit(g)} disabled={busy}>
								Salvează
							</button>
						</div>
					</div>
				{:else if canManage}
					<button
						class="bg-tg-secondary text-tg-text mt-2 text-xs"
						onclick={() => startEdit(g)}
						disabled={busy}
					>
						Editează implicitările
					</button>
				{/if}

				{#if openId === g.id}
					<div class="mt-2 rounded-md border border-tg-separator p-2 text-sm">
						{#if rosterBusy}
							<p class="text-hint">Se încarcă…</p>
						{:else if roster.length === 0}
							<p class="text-hint">
								Niciun membru urmărit încă. Rulează /sync în grup după /setgrup.
							</p>
						{:else}
							<ul>
								{#each roster as m (m.userId)}
									<li class="py-0.5">
										{m.firstName ?? `#${m.userId}`}{m.username ? ` (@${m.username})` : ''}
										<span class="text-hint text-xs"> · {m.status}</span>
									</li>
								{/each}
							</ul>
						{/if}
					</div>
				{/if}
			</li>
		{/each}
	</ul>
{/if}
