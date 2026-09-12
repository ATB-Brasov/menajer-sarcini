<script lang="ts">
	import { browser } from '$app/environment';
	import { getInitData } from '$lib/telegram';

	const inTelegram = browser && !!getInitData();
</script>

<div class="flex min-h-[70vh] flex-col items-center justify-center gap-3 text-center">
	<h1 class="text-2xl font-bold">ATBot</h1>
	{#if inTelegram}
		<p class="text-hint text-sm">Se autentifică…</p>
	{:else}
		<p class="text-hint max-w-xs text-sm">
			Autentificare necesară. Deschide aplicația din Telegram sau folosește una dintre metodele de
			mai jos.
		</p>
		<p class="text-hint text-xs">În curând: autentificare cu Google și email + parolă.</p>
	{/if}
</div>
