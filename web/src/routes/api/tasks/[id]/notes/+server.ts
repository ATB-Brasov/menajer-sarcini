import { json } from '@sveltejs/kit';
import { handle, getService, noteSchema, parseBody, requireUser } from '$lib/server/api';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ params, request }) =>
	handle(async () => {
		const userId = await requireUser(request);
		const body = await parseBody(request, noteSchema);
		const note = await getService().addNote(Number(params.id), userId, body.text);
		return json(note, { status: 201 });
	});
