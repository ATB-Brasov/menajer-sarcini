import adapter from '@sveltejs/adapter-node';

/** @type {import('@sveltejs/kit').Config} */
const config = {
	compilerOptions: {
		// Force runes mode for the project. Can be removed in svelte 6.
		runes: true
	},

	kit: {
		adapter: adapter()
	}
};

export default config;
