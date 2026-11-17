import type { Volunteer } from '$lib/types';

// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
	namespace App {
		// interface Error {}
		interface Locals {
			volunteer: Volunteer | null;
		}
		// interface PageData {}
		interface PageState {
			/** Shallow-routing flag: the «Mai mult» sheet is open (BottomNav). */
			moreNav?: boolean;
		}
		// interface Platform {}
	}
}

export {};
