<script lang="ts">
	import type { Attachment } from 'svelte/attachments';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { pushState } from '$app/navigation';
	import { isAdmin, type Volunteer } from '$lib/api';

	let { volunteer }: { volunteer: Volunteer | null } = $props();

	type NavHref =
		| '/'
		| '/sarcini'
		| '/proiecte'
		| '/departamente'
		| '/voluntari'
		| '/grupe'
		| '/etichete'
		| '/cos'
		| '/cont';

	type NavItem = {
		href: NavHref;
		label: string;
		exact?: boolean;
		/** Outline icon path data — same heroicons inline-SVG style as before. */
		icon: string[];
	};

	/** High-frequency destinations that stay one tap away on the bar. */
	const primary: NavItem[] = [
		{
			href: '/',
			label: 'Sarcini',
			exact: true,
			icon: [
				'M8.25 6.75h12M8.25 12h12m-12 5.25h12M3.75 6.75h.007v.008H3.75V6.75zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0zM3.75 12h.007v.008H3.75V12zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0zm-.375 5.25h.007v.008H3.75v-.008zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0z'
			]
		},
		{
			href: '/sarcini',
			label: 'Toate',
			icon: ['M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z']
		},
		{
			href: '/proiecte',
			label: 'Proiecte',
			icon: [
				'M2.25 12.75V12A2.25 2.25 0 014.5 9.75h15A2.25 2.25 0 0121.75 12v.75m-8.69-6.44l-2.12-2.12a1.5 1.5 0 00-1.061-.44H4.5A2.25 2.25 0 002.25 6v12a2.25 2.25 0 002.25 2.25h15A2.25 2.25 0 0021.75 18V9a2.25 2.25 0 00-2.25-2.25h-5.379a1.5 1.5 0 01-1.06-.44z'
			]
		}
	];

	/** Lower-frequency destinations, grouped behind the «Mai mult» sheet. */
	const more: NavItem[] = [
		{
			href: '/departamente',
			label: 'Departamente',
			icon: [
				'M3.75 21h16.5M4.5 3h15M5.25 3v18m13.5-18v18M9 6.75h1.5m-1.5 3h1.5m-1.5 3h1.5m3-6H15m-1.5 3H15m-1.5 3H15M9 21v-3.375c0-.621.504-1.125 1.125-1.125h3.75c.621 0 1.125.504 1.125 1.125V21'
			]
		},
		{
			href: '/voluntari',
			label: 'Voluntari',
			icon: [
				'M15 19.128a9.38 9.38 0 002.625.372 9.337 9.337 0 004.121-.952 4.125 4.125 0 00-7.533-2.493M15 19.128v-.003c0-1.113-.285-2.16-.786-3.07M15 19.128v.106A12.318 12.318 0 018.624 21c-2.331 0-4.512-.645-6.374-1.766l-.001-.109a6.375 6.375 0 0111.964-3.07M12 6.375a3.375 3.375 0 11-6.75 0 3.375 3.375 0 016.75 0zm8.25 2.25a2.625 2.625 0 11-5.25 0 2.625 2.625 0 015.25 0z'
			]
		},
		{
			href: '/grupe',
			label: 'Grupe',
			icon: [
				'M2.25 12.76c0 1.6 1.123 2.994 2.707 3.227 1.087.16 2.185.283 3.293.369V21l4.076-4.076a1.526 1.526 0 011.037-.443 48.282 48.282 0 005.68-.494c1.584-.233 2.707-1.626 2.707-3.228V6.741c0-1.602-1.123-2.995-2.707-3.228A48.394 48.394 0 0012 3c-2.392 0-4.744.175-7.043.513C3.373 3.746 2.25 5.14 2.25 6.741v6.018z'
			]
		},
		{
			href: '/etichete',
			label: 'Etichete',
			icon: [
				'M9.568 3H5.25A2.25 2.25 0 0 0 3 5.25v4.318c0 .597.237 1.17.659 1.591l9.581 9.581c.699.699 1.78.872 2.607.33a18.095 18.095 0 0 0 5.223-5.223c.542-.827.369-1.908-.33-2.607L11.16 3.66A2.25 2.25 0 0 0 9.568 3Z',
				'M6 6h.008v.008H6V6Z'
			]
		},
		{
			// Admin-only: the /cos route answers 403 for everyone else.
			href: '/cos',
			label: 'Coș de gunoi',
			icon: [
				'm14.74 9-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 0 1-2.244 2.077H8.084a2.25 2.25 0 0 1-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 0 0-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 0 1 3.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 0 0-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 0 0-7.5 0'
			]
		},
		{
			href: '/cont',
			label: 'Cont',
			icon: [
				'M15.75 6a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0zM4.501 20.118a7.5 7.5 0 0114.998 0A17.933 17.933 0 0112 21.75c-2.676 0-5.216-.584-7.499-1.632z'
			]
		}
	];

	/** Trash is gated exactly like the /cos route and the «Toate» page link. */
	const visibleMore = $derived(
		more.filter((item) => item.href !== '/cos' || (volunteer !== null && isAdmin(volunteer.role)))
	);

	const current = $derived(page.url.pathname);
	const isActive = (item: NavItem) => {
		const target = resolve(item.href);
		return item.exact ? current === target : current.startsWith(target);
	};
	const moreActive = $derived(visibleMore.some((item) => isActive(item)));

	// Shallow routing (the SvelteKit-recommended pattern for mobile sheets):
	// opening pushes a history entry, so the back button dismisses the sheet
	// instead of leaving the page — while every item inside stays a plain link,
	// so normal navigation, open-in-new-tab and forward/back keep working.
	// A full navigation resets `page.state`, which closes the sheet on its own.
	const moreOpen = $derived(page.state.moreNav === true);

	let moreBtn: HTMLButtonElement | undefined;
	let sheet: HTMLDivElement | undefined;

	/** Remember the trigger so focus can return to it when the sheet closes. */
	const captureTrigger: Attachment<HTMLButtonElement> = (element) => {
		moreBtn = element;
		return () => {
			moreBtn = undefined;
		};
	};

	/** Move focus into the sheet as soon as it opens (aria-modal dialog). */
	const focusSheet: Attachment<HTMLDivElement> = (element) => {
		sheet = element;
		element.focus();
		return () => {
			sheet = undefined;
		};
	};

	function openMore() {
		if (moreOpen) return;
		pushState('', { ...page.state, moreNav: true });
	}

	function closeMore() {
		if (page.state.moreNav) history.back();
	}

	function dismiss() {
		closeMore();
		moreBtn?.focus();
	}

	function toggleMore() {
		if (moreOpen) dismiss();
		else openMore();
	}

	function onWindowKeydown(e: KeyboardEvent) {
		if (!moreOpen) return;
		if (e.key === 'Escape') {
			dismiss();
			return;
		}
		// Keep Tab inside the sheet while it is open (`aria-modal`). Middle
		// links keep their default order; only the edges and focus outside the
		// sheet are redirected.
		if (e.key !== 'Tab' || !sheet) return;
		const links = sheet.querySelectorAll<HTMLAnchorElement>('a[href]');
		if (links.length === 0) return;
		const first = links[0];
		const last = links[links.length - 1];
		const active = document.activeElement;
		const inside = active instanceof Node && sheet.contains(active);
		const onSheet = active === sheet;
		const target = e.shiftKey
			? inside && !onSheet && active !== first
				? null // default: move to the previous link
				: last
			: inside && !onSheet && active !== last
				? null // default: move to the next link
				: first;
		if (target) {
			e.preventDefault();
			target.focus();
		}
	}
</script>

{#snippet icon(paths: string[])}
	<svg
		class="h-5 w-5"
		viewBox="0 0 24 24"
		fill="none"
		stroke="currentColor"
		stroke-width="1.5"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
	>
		{#each paths as d (d)}
			<path {d} />
		{/each}
	</svg>
{/snippet}

<svelte:window onkeydown={onWindowKeydown} />

<nav class="tabbar" aria-label="Navigare principală">
	{#each primary as tab (tab.href)}
		{@const active = isActive(tab)}
		<a
			class="tabitem {active ? 'tabitem-active' : ''}"
			href={resolve(tab.href)}
			aria-current={active ? 'page' : undefined}
		>
			{@render icon(tab.icon)}
			{tab.label}
		</a>
	{/each}
	<button
		type="button"
		class="tabitem {moreActive ? 'tabitem-active' : ''}"
		{@attach captureTrigger}
		aria-current={moreActive ? 'page' : undefined}
		aria-expanded={moreOpen}
		aria-haspopup="dialog"
		aria-controls={moreOpen ? 'more-nav-sheet' : undefined}
		onclick={toggleMore}
	>
		{@render icon([
			'M6.75 12a.75.75 0 1 1-1.5 0 .75.75 0 0 1 1.5 0ZM12.75 12a.75.75 0 1 1-1.5 0 .75.75 0 0 1 1.5 0ZM18.75 12a.75.75 0 1 1-1.5 0 .75.75 0 0 1 1.5 0Z'
		])}
		Mai mult
	</button>
</nav>

{#if moreOpen}
	<div class="fixed inset-0 z-50 flex items-end justify-center">
		<button
			type="button"
			class="absolute inset-0 h-full w-full cursor-default rounded-none border-0 bg-black/50 p-0"
			aria-label="Închide"
			onclick={dismiss}
		></button>
		<div
			{@attach focusSheet}
			id="more-nav-sheet"
			role="dialog"
			aria-modal="true"
			aria-labelledby="more-nav-title"
			tabindex="-1"
			class="bg-tg-section relative max-h-[85vh] w-full max-w-md overflow-y-auto rounded-t-2xl p-4 pb-8 outline-none"
		>
			<div class="bg-tg-separator mx-auto mb-3 h-1 w-10 rounded-full"></div>
			<h2 id="more-nav-title" class="text-tg-hint pb-2 text-sm font-semibold">Mai mult</h2>
			<ul class="flex flex-col">
				{#each visibleMore as item (item.href)}
					{@const active = isActive(item)}
					<li>
						<a
							class="hover:bg-tg-secondary flex min-h-11 items-center gap-3 rounded-lg px-3 no-underline {active
								? 'text-tg-accent'
								: 'text-tg-text'}"
							href={resolve(item.href)}
							aria-current={active ? 'page' : undefined}
						>
							{@render icon(item.icon)}
							<span>{item.label}</span>
						</a>
					</li>
				{/each}
			</ul>
		</div>
	</div>
{/if}
