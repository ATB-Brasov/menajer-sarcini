<script lang="ts">
	import { browser } from '$app/environment';
	import { mountTelegramWidget } from '$lib/telegram';
	import type { WidgetUser } from '$lib/telegram';

	const botUser = import.meta.env.VITE_BOT_USERNAME as string | undefined;

	let { onLogin }: { onLogin: (user: WidgetUser) => Promise<void> } = $props();

	let panel = $state<HTMLDivElement | null>(null);
	let busy = $state(false);
	let handled = false;

	if (browser && botUser) {
		$effect(() => {
			const run = async (user: WidgetUser) => {
				if (handled) return;
				handled = true;
				busy = true;
				try {
					await onLogin(user);
				} finally {
					busy = false;
				}
			};
			if (!panel) return;
			return mountTelegramWidget(panel, botUser, (user) => void run(user));
		});
	}
</script>

<div class="flex flex-col items-center gap-1.5" bind:this={panel}>
	{#if busy}
		<span class="text-hint text-xs">Se procesează…</span>
	{/if}
</div>
