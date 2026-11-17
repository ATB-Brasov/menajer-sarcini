import { json } from '@sveltejs/kit';
import {
	handle,
	getService,
	parseBody,
	requireVolunteer,
	overrideSetSchema,
	overrideTargetSchema
} from '$lib/server/api';
import type { RequestHandler } from './$types';

/** My per-scope overrides (§9). */
export const GET: RequestHandler = async ({ request, locals }) =>
	handle(async () => {
		const actor = await requireVolunteer(request, locals);
		return json(await getService().listMyOverrides(actor.id));
	});

/** Sets an override (personal preference — no role gate). */
export const PUT: RequestHandler = async ({ request, locals }) =>
	handle(async () => {
		const actor = await requireVolunteer(request, locals);
		const body = await parseBody(request, overrideSetSchema);
		const { mode, ...target } = body;
		return json(await getService().setNotificationOverride(target, mode, actor.id));
	});

/** Clears an override back to the urgent-only default. */
export const DELETE: RequestHandler = async ({ request, locals }) =>
	handle(async () => {
		const actor = await requireVolunteer(request, locals);
		const target = await parseBody(request, overrideTargetSchema);
		return json(await getService().setNotificationOverride(target, null, actor.id));
	});
