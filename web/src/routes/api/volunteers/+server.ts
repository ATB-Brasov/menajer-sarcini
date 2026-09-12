import { json } from '@sveltejs/kit';
import { handle, getService } from '$lib/server/api';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async () =>
	handle(async () => json(await getService().listVolunteers()));
