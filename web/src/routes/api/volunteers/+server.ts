import { json } from '@sveltejs/kit';
import { handle, getService, parseBody, requireVolunteer, accountSchema } from '$lib/server/api';
import { isAdmin } from '$lib/types';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ request, locals }) =>
	handle(async () => {
		await requireVolunteer(request, locals);
		return json(await getService().listVolunteers());
	});

/**
 * Admin-created account (WP-style): admin supplies email + name, the server
 * generates a temp password shown exactly once and returned here.
 */
export const POST: RequestHandler = async ({ request, locals }) =>
	handle(async () => {
		const actor = await requireVolunteer(request, locals);
		if (!isAdmin(actor.role))
			return json(
				{ error: 'forbidden', message: 'Doar administratorii pot crea conturi' },
				{ status: 403 }
			);

		const body = await parseBody(request, accountSchema);
		const result = await getService().createAccount({
			email: body.email,
			firstName: body.firstName ?? null,
			lastName: body.lastName ?? null,
			role: body.role
		});
		return json(result, { status: 201 });
	});
