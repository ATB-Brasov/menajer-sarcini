import { json, error } from '@sveltejs/kit';
import { z } from 'zod';
import { getAuthorizedUserId } from '$lib/server/auth';
import { ServiceError, TaskService } from '$lib/server/core/services';
import { createDb } from '$lib/server/db';

const createSchema = z.object({
	title: z.string().trim().min(1).max(200),
	points: z.number().int().min(1).max(1000).optional()
});

const noteSchema = z.object({
	text: z.string().trim().min(1).max(2000)
});

export function getService(): TaskService {
	return new TaskService(createDb());
}

/** Runs a handler, mapping domain errors to HTTP responses. */
export async function handle(fn: () => Promise<Response>): Promise<Response> {
	try {
		return await fn();
	} catch (e) {
		if (e instanceof ServiceError) {
			const status = e.code === 'task_not_found' ? 404 : e.code === 'not_assignee' ? 403 : 409;
			return json({ error: e.code, message: e.message }, { status });
		}
		throw e;
	}
}

/** 401s unless the request carries a valid Mini App identity (or dev header). */
export async function requireUser(request: Request): Promise<number> {
	const userId = getAuthorizedUserId(request);
	if (userId === null) error(401, 'Neautorizat');
	return userId;
}

export async function parseBody<T extends z.ZodType>(
	request: Request,
	schema: T
): Promise<z.output<T>> {
	const result = schema.safeParse(await request.json().catch(() => null));
	if (!result.success) error(400, result.error.message);
	return result.data;
}

export { createSchema, noteSchema };
