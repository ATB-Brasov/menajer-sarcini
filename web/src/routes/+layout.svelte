<script lang="ts">
	import favicon from '$lib/assets/favicon.svg';
	import '../app.css';
	import { invalidateAll } from '$app/navigation';
	import { api, DEV_USER_ID } from '$lib/api';
	import { initTelegram, getInitData } from '$lib/telegram';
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
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
</svelte:head>

{#if data.volunteer}
	<main class="mx-auto w-full max-w-md px-4 pt-3 pb-8">
		{@render children()}
	</main>
{:else}
	<Login />
{/if}
