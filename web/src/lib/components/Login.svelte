<script lang="ts">
	import { browser } from '$app/environment';
	import { invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { api, ApiError } from '$lib/api';
	import { getInitData, type WidgetUser } from '$lib/telegram';
	import TelegramWidget from '$lib/components/TelegramWidget.svelte';

	const inTelegram = browser && !!getInitData();
	const botUser = import.meta.env.VITE_BOT_USERNAME as string | undefined;

	let identifier = $state('');
	let password = $state('');
	let busy = $state(false);
	let error = $state<string | null>(null);

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		if (busy) return;
		busy = true;
		error = null;
		try {
			await api.login(identifier, password);
			await invalidateAll();
		} catch (err) {
			error =
				err instanceof ApiError ? err.message : err instanceof Error ? err.message : String(err);
		} finally {
			busy = false;
		}
	}

	async function widgetLogin(user: WidgetUser) {
		error = null;
		try {
			await api.loginWithWidget(user);
			await invalidateAll();
		} catch (err) {
			error =
				err instanceof ApiError ? err.message : err instanceof Error ? err.message : String(err);
		}
	}
</script>

<div class="flex min-h-[70vh] flex-col items-center justify-center gap-3 text-center">
	<h1 class="text-2xl font-bold">ATBot</h1>

	{#if inTelegram}
		<p class="text-hint text-sm">Se autentifică…</p>
	{:else}
		<p class="text-hint max-w-xs text-sm">
			Autentificare necesară. Conturile sunt create de administratori; scrie-le pentru a primi
			datele de acces.
		</p>

		<form onsubmit={submit} class="flex w-full max-w-xs flex-col gap-3">
			<input
				class="bg-tg-secondary-bg text-tg-text w-full rounded-md px-3 py-2"
				type="text"
				autocomplete="username"
				placeholder="Email sau @username"
				bind:value={identifier}
			/>
			<input
				class="bg-tg-secondary-bg text-tg-text w-full rounded-md px-3 py-2"
				type="password"
				autocomplete="current-password"
				placeholder="Parolă"
				bind:value={password}
			/>
			<button
				class="bg-tg-button text-tg-button-text rounded-md px-3 py-2"
				type="submit"
				disabled={busy}
			>
				{busy ? 'Se autentifică…' : 'Autentificare'}
			</button>
		</form>

		{#if error}
			<p class="text-danger">{error}</p>
		{/if}

		<a href={resolve('/recuperare')} class="text-hint text-xs underline">Ai uitat parola?</a>

		{#if botUser}
			<div class="flex w-full max-w-xs flex-col items-center gap-2 pt-3">
				<span class="text-hint text-xs">sau continuă cu Telegram:</span>
				<TelegramWidget onLogin={widgetLogin} />
			</div>
		{/if}
	{/if}
</div>
