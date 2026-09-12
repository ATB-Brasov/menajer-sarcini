import { json } from '@sveltejs/kit';
import { handle, getService, noteSchema, parseBody, requireVolunteer } from '$lib/server/api';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ params, request, locals }) =>
	handle(async () => {
		const volunteer = await requireVolunteer(request, locals);
		const body = await parseBody(request, noteSchema);
		const note = await getService().addNote(Number(params.id), volunteer.telegramId, body.text);
		return json(note, { status: 201 });
	});
