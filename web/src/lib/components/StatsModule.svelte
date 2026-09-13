<script lang="ts">
	import type { DashboardSummary } from '$lib/types';

	let {
		points,
		summary
	}: {
		points: number;
		summary: DashboardSummary;
	} = $props();

	// The bar and the "X din Y" number come from the same summary object.
	const percent = $derived(
		summary.total === 0 ? 0 : Math.round((summary.finished / summary.total) * 100)
	);
</script>

<section class="bg-tg-section mb-4 rounded-xl p-4">
	<div class="flex items-stretch justify-around text-center">
		<div>
			<div class="text-2xl font-bold">{points}</div>
			<div class="text-hint text-xs">puncte</div>
		</div>
		<div class="bg-tg-separator w-px"></div>
		<div>
			<div class="text-2xl font-bold">{summary.inProgress}</div>
			<div class="text-hint text-xs">în lucru</div>
		</div>
		<div class="bg-tg-separator w-px"></div>
		<div>
			<div class="text-2xl font-bold">{summary.finished}/{summary.total}</div>
			<div class="text-hint text-xs">terminate</div>
		</div>
	</div>
	<div class="bg-tg-secondary mt-3 h-1.5 overflow-hidden rounded-full">
		<div class="bg-tg-success h-full rounded-full" style="width: {percent}%"></div>
	</div>
</section>
