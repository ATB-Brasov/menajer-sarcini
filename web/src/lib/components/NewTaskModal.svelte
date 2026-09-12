<script lang="ts">
	import { api } from '$lib/api';
	import { haptic } from '$lib/telegram';

	let { onclose, oncreated }: { onclose: () => void; oncreated: () => Promise<void> } = $props();

	let title = $state('');
	let points = $state(1);
	let description = $state('');
	let creating = $state(false);
	let error = $state<string | null>(null);
	let titleInput = $state<HTMLInputElement | null>(null);

	$effect(() => {
		titleInput?.focus();
	});

	async function submit() {
		if (!title.trim() || creating) return;
		creating = true;
		error = null;
		try {
			await api.createTask(title.trim(), points || 1, description.trim() || undefined);
			haptic('success');
			await oncreated();
			onclose();
		} catch (e) {
			haptic('error');
			error = e instanceof Error ? e.message : String(e);
		} finally {
			creating = false;
		}
	}

	function onkeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') onclose();
	}
</script>

<svelte:window {onkeydown} />

<div class="fixed inset-0 z-50 flex items-end justify-center">
	<button
		type="button"
		class="absolute inset-0 h-full w-full cursor-default rounded-none border-0 bg-black/50 p-0"
		aria-label="Închide"
		onclick={onclose}
	></button>
	<div class="bg-tg-section relative w-full max-w-md rounded-t-2xl p-4 pb-8">
		<div class="bg-tg-separator mx-auto mb-3 h-1 w-10 rounded-full"></div>
		<h2 class="mb-3 text-lg font-bold">Sarcină nouă</h2>
		<form
			class="flex flex-col gap-3"
			onsubmit={(e) => {
				e.preventDefault();
				submit();
			}}
		>
			<input
				bind:this={titleInput}
				bind:value={title}
				type="text"
				placeholder="Titlu…"
				maxlength={200}
			/>
			<textarea
				bind:value={description}
				placeholder="Descriere (opțional)…"
				rows={3}
				maxlength={2000}></textarea>
			<label class="text-hint flex items-center gap-2 text-sm">
				Puncte
				<input class="w-20" type="number" min={1} max={100} bind:value={points} />
			</label>
			{#if error}
				<p class="text-danger">{error}</p>
			{/if}
			<div class="flex gap-2">
				<button type="button" class="btn-secondary flex-1" onclick={onclose}>Anulează</button>
				<button type="submit" class="flex-1" disabled={creating || !title.trim()}>
					{creating ? 'Se adaugă…' : 'Adaugă'}
				</button>
			</div>
		</form>
	</div>
</div>
