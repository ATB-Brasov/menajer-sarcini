import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
	plugins: [sveltekit()],

	server: {
		allowedHosts: ['.shares.zrok.io']
	},
	test: {
		include: ['src/**/*.test.ts']
	}
});
