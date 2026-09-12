<script lang="ts">
	import favicon from '$lib/assets/favicon.svg';
	import '../app.css';
	import { invalidateAll } from '$app/navigation';
	import { api, ApiError } from '$lib/api';
	import { DEV_USER_ID } from '$lib/api';
	import { initTelegram, getInitData, haptic } from '$lib/telegram';
	import Login from '$lib/components/Login.svelte';

	let { children, data } = $props();

	initTelegram();

	// Telegram injects initData client-side, so the first SSR pass is
	// unauthenticated. Exchange it for a session cookie, then re-run loads —
	// from then on the server can authenticate every request. In a plain dev
	// browser this only happens when VITE_DEV_USER_ID is set.
	$effect(() => {
		if (!data.volunteer && (getInitData() || DEV_USER_ID)) {
			api
				.establishSession()
				.then(() => invalidateAll())
				.catch(() => {});
		}
	});

	// --- forced first-login password change (temp password flow) ---
	let newPassword = $state('');
	let confirmPassword = $state('');
	let forcing = $state(false);
	let forcedError = $state<string | null>(null);

	async function setInitialPassword() {
		if (forcing || newPassword.length < 8) {
			forcedError = newPassword.length < 8 ? 'Parola trebuie să aibă cel puțin 8 caractere' : null;
			return;
		}
		if (newPassword !== confirmPassword) {
			forcedError = 'Parolele nu coincid';
			return;
		}
		forcing = true;
		forcedError = null;
		try {
			await api.changePassword(undefined, newPassword);
			haptic('success');
			await invalidateAll();
		} catch (err) {
			haptic('error');
			forcedError =
				err instanceof ApiError ? err.message : err instanceof Error ? err.message : String(err);
		} finally {
			forcing = false;
		}
	}

	const mustSetPassword = $derived(data.volunteer?.mustSetPassword ?? false);
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
</svelte:head>

{#if data.volunteer && mustSetPassword}
	<div
		class="mx-auto flex min-h-[70vh] w-full max-w-md flex-col items-center justify-center gap-3 px-4"
	>
		<h1 class="text-xl font-bold">Setare parolă</h1>
		<p class="text-hint max-w-xs text-center text-sm">
			Prima autentificare cu parola temporară. Alege o parolă nouă, personală.
		</p>
		<form class="flex w-full max-w-xs flex-col gap-3" onsubmit={(e) => e.preventDefault()}>
			<input
				type="password"
				autocomplete="new-password"
				placeholder="Parola nouă (min 8)"
				bind:value={newPassword}
			/>
			<input
				type="password"
				autocomplete="new-password"
				placeholder="Confirmă parola"
				bind:value={confirmPassword}
			/>
			<button type="submit" onclick={setInitialPassword} disabled={forcing}>
				{forcing ? 'Se salvează…' : 'Salvează'}
			</button>
		</form>
		{#if forcedError}
			<p class="text-danger">{forcedError}</p>
		{/if}
	</div>
{:else if data.volunteer}
	<main class="mx-auto w-full max-w-md px-4 pt-3 pb-8">
		{@render children()}
	</main>
{:else}
	<Login />
{/if}
