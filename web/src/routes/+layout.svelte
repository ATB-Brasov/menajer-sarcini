<script lang="ts">
	import favicon from '$lib/assets/favicon.svg';
	import '../app.css';
	import { invalidateAll, goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { browser } from '$app/environment';
	import { api, ApiError } from '$lib/api';
	import { DEV_USER_ID } from '$lib/api';
	import { initTelegram, getInitData, getStartParam, haptic } from '$lib/telegram';
	import { page } from '$app/state';
	import Login from '$lib/components/Login.svelte';
	import BottomNav from '$lib/components/BottomNav.svelte';

	let { children, data } = $props();

	initTelegram();

	// Deep link from a group button: t.me/<bot>/<app>?startapp=task-<id> (view)
	// or edit-<id> (open the edit form directly). Handled here, before the
	// dashboard renders: establish the session first (the task page needs it),
	// then navigate — one round trip instead of dashboard → redirect → reload.
	const startParam = getStartParam();
	const deepLink = startParam?.match(/^(task|edit)-(\d+)$/);
	let booting = $state(browser && deepLink !== undefined);
	let deepLinkHandled = false;

	// Telegram injects initData client-side, so the first SSR pass is
	// unauthenticated. Exchange it for a session cookie, then re-run loads —
	// from then on the server can authenticate every request. In a plain dev
	// browser this only happens when VITE_DEV_USER_ID is set.
	$effect(() => {
		if (deepLink && !deepLinkHandled) {
			deepLinkHandled = true;
			void (async () => {
				try {
					if (!data.volunteer && (getInitData() || DEV_USER_ID)) {
						await api.establishSession();
					}
				} catch {
					// navigation proceeds anyway; the task page shows what it can
				}
				const suffix = deepLink[1] === 'edit' ? '/edit' : '';
				// invalidateAll re-runs the root layout load, which now sees the
				// fresh session cookie — without it the layout would still render
				// Login over the target page.
				await goto(resolve(`/tasks/${deepLink[2]}${suffix}`), { invalidateAll: true });
				booting = false;
			})();
		} else if (!deepLink && !data.volunteer && (getInitData() || DEV_USER_ID)) {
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

{#if booting}
	<!-- Deep link in flight: skip the dashboard flash entirely -->
	<div class="flex min-h-[70vh] items-center justify-center">
		<p class="text-hint text-sm">Se deschide…</p>
	</div>
{:else if data.volunteer && mustSetPassword}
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
	<main class="mx-auto w-full max-w-md px-4 pt-3 pb-24">
		{@render children()}
	</main>
	<BottomNav volunteer={data.volunteer} />
{:else if page.url.pathname === '/recuperare'}
	<!-- Recovery must be reachable while logged out, over the Login gate -->
	<main class="mx-auto w-full max-w-md px-4 pt-3 pb-24">
		{@render children()}
	</main>
{:else}
	<Login />
{/if}
