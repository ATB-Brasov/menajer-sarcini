<script lang="ts">
	type TabId = 'mine' | 'available';

	let {
		value,
		mineCount,
		availableCount,
		onchange
	}: {
		value: TabId;
		mineCount: number;
		availableCount: number;
		onchange: (tab: TabId) => void;
	} = $props();

	const tabs: { id: TabId; label: string }[] = [
		{ id: 'mine', label: 'Ale mele' },
		{ id: 'available', label: 'Disponibile' }
	];
</script>

<div class="segmented" role="tablist" aria-label="Filtru sarcini">
	{#each tabs as tab (tab.id)}
		<button
			type="button"
			role="tab"
			aria-selected={value === tab.id}
			class="segmented-item {value === tab.id ? 'segmented-item-active' : ''}"
			onclick={() => onchange(tab.id)}
		>
			{tab.label} · {tab.id === 'mine' ? mineCount : availableCount}
		</button>
	{/each}
</div>
