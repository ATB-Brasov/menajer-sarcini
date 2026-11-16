import { sveltekit } from '@sveltejs/kit/vite';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, type Plugin } from 'vitest/config';

/**
 * Dev only: kick off the app init (DB migrations, Telegram bot long-polling)
 * as soon as the dev server starts listening. SvelteKit runs the `init` hook
 * from hooks.server.ts lazily — before the very first request — which leaves
 * the bot unreachable after a restart until somebody opens the page.
 * `init()` is memoized, so the later SvelteKit call is a no-op.
 */
function eagerInit(): Plugin {
	return {
		name: 'atbot-eager-init',
		configureServer(server) {
			// Returned hooks run after vite's internal middlewares are installed.
			return () => {
				server.httpServer?.once('listening', () => {
					void server
						.ssrLoadModule('/src/hooks.server.ts')
						.then((m: { init?: () => Promise<void> }) => m.init?.())
						.catch((err) => console.error('[atbot] eager init failed:', err));
				});
			};
		}
	};
}

export default defineConfig({
	plugins: [tailwindcss(), sveltekit(), eagerInit()],

	server: {
		allowedHosts: ['.shares.zrok.io']
	},
	test: {
		include: ['src/**/*.test.ts']
	}
});
