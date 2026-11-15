<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { api, ApiError } from '$lib/api';

	let identifier = $state('');
	let code = $state('');
	let newPassword = $state('');
	let confirm = $state('');
	let step = $state<'request' | 'confirm' | 'done'>('request');
	let busy = $state(false);
	let error = $state<string | null>(null);
	let notice = $state<string | null>(null);

	/** Step 1: ask for a code, delivered as a Telegram DM. */
	async function requestCode(e: SubmitEvent) {
		e.preventDefault();
		if (busy) return;
		busy = true;
		error = null;
		try {
			await api.forgotPassword(identifier);
			// Generic on purpose: never reveals whether the account exists.
			notice =
				'Dacă contul există și are un cont Telegram legat, codul de recuperare a fost trimis prin Telegram (valabil 15 minute).';
			step = 'confirm';
		} catch (err) {
			error =
				err instanceof ApiError ? err.message : err instanceof Error ? err.message : String(err);
		} finally {
			busy = false;
		}
	}

	/** Step 2: code + new password. */
	async function reset(e: SubmitEvent) {
		e.preventDefault();
		if (busy) return;
		if (newPassword !== confirm) {
			error = 'Parolele nu coincid';
			return;
		}
		busy = true;
		error = null;
		try {
			await api.resetPassword(identifier, code, newPassword);
			step = 'done';
		} catch (err) {
			error =
				err instanceof ApiError ? err.message : err instanceof Error ? err.message : String(err);
		} finally {
			busy = false;
		}
	}

	async function backToLogin() {
		await goto(resolve('/'));
	}
</script>

<div class="flex min-h-[70vh] flex-col items-center justify-center gap-3 text-center">
	<h1 class="text-xl font-bold">Recuperare parolă</h1>

	{#if step === 'request'}
		<p class="text-hint max-w-xs text-sm">
			Introdu emailul sau @username-ul contului. Codul de recuperare îți va fi trimis prin Telegram,
			în chatul cu botul.
		</p>
		<form onsubmit={requestCode} class="flex w-full max-w-xs flex-col gap-3">
			<input
				class="bg-tg-secondary-bg text-tg-text w-full rounded-md px-3 py-2"
				type="text"
				autocomplete="username"
				placeholder="Email sau @username"
				bind:value={identifier}
			/>
			<button
				class="bg-tg-button text-tg-button-text rounded-md px-3 py-2"
				type="submit"
				disabled={busy}
			>
				{busy ? 'Se trimite…' : 'Trimite codul'}
			</button>
		</form>
	{:else if step === 'confirm'}
		<p class="text-hint max-w-xs text-sm">{notice}</p>
		<form onsubmit={reset} class="flex w-full max-w-xs flex-col gap-3">
			<input
				class="bg-tg-secondary-bg text-tg-text w-full rounded-md px-3 py-2 text-center tracking-widest"
				type="text"
				inputmode="numeric"
				maxlength={6}
				autocomplete="one-time-code"
				placeholder="Cod din Telegram"
				bind:value={code}
			/>
			<input
				class="bg-tg-secondary-bg text-tg-text w-full rounded-md px-3 py-2"
				type="password"
				autocomplete="new-password"
				placeholder="Parola nouă (min 8)"
				bind:value={newPassword}
			/>
			<input
				class="bg-tg-secondary-bg text-tg-text w-full rounded-md px-3 py-2"
				type="password"
				autocomplete="new-password"
				placeholder="Confirmă parola"
				bind:value={confirm}
			/>
			<button
				class="bg-tg-button text-tg-button-text rounded-md px-3 py-2"
				type="submit"
				disabled={busy}
			>
				{busy ? 'Se salvează…' : 'Setează parola nouă'}
			</button>
			<button
				class="text-hint text-xs underline"
				type="button"
				disabled={busy}
				onclick={() => (step = 'request')}
			>
				Schimbă contul / retrimitere cod
			</button>
		</form>
	{:else}
		<p class="text-sm">Parola a fost schimbată. Autentifică-te cu parola nouă.</p>
		<button
			class="bg-tg-button text-tg-button-text rounded-md px-3 py-2"
			type="button"
			onclick={backToLogin}
		>
			Catre autentificare
		</button>
	{/if}

	{#if error}
		<p class="text-danger">{error}</p>
	{/if}
</div>
