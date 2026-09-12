import { json, error } from '@sveltejs/kit';
import { z } from 'zod';
import { getAuthorizedUser } from '$lib/server/auth';
import { ServiceError, TaskService } from '$lib/server/core/services';
import { createDb } from '$lib/server/db';
import type { Volunteer } from '$lib/types';

const createSchema = z.object({
	title: z.string().trim().min(1).max(200),
	description: z.string().trim().max(4000).optional(),
	points: z.number().int().min(1).max(1000).optional()
});

const noteSchema = z.object({
	text: z.string().trim().min(1).max(2000)
});

const roleSchema = z.object({
	role: z.enum(['owner', 'admin', 'volunteer'])
});

const statusSchema = z.object({
	status: z.enum(['idle', 'working', 'canceled', 'finished']).optional(),
	title: z.string().trim().min(1).max(200).optional(),
	description: z.string().trim().max(4000).nullable().optional(),
	points: z.number().int().min(1).max(1000).optional(),
	deadline: z.string().datetime({ offset: true }).nullable().optional()
});

export function getService(): TaskService {
	return new TaskService(createDb());
}

const ERROR_STATUS: Record<ServiceError['code'], number> = {
	task_not_found: 404,
	volunteer_not_found: 404,
	not_assignee: 403,
	forbidden: 403,
	task_not_idle: 409,
	task_not_working: 409,
	invalid_role: 400
};

/** Runs a handler, mapping domain errors to HTTP responses. */
export async function handle(fn: () => Promise<Response>): Promise<Response> {
	try {
		return await fn();
	} catch (e) {
		if (e instanceof ServiceError) {
			return json({ error: e.code, message: e.message }, { status: ERROR_STATUS[e.code] });
		}
		throw e;
	}
}

/**
 * Resolves the acting volunteer from the session cookie (set by the hook into
 * `locals`), falling back to a `tma` initData header (or the dev header) for
 * stateless callers. Upserts so names stay fresh and the row exists.
 */
export async function requireVolunteer(request: Request, locals?: App.Locals): Promise<Volunteer> {
	if (locals?.volunteer) return locals.volunteer;

	const user = getAuthorizedUser(request);
	if (!user) error(401, 'Neautorizat');
	return getService().upsertVolunteer({
		telegramId: user.id,
		firstName: user.firstName ?? null,
		lastName: user.lastName ?? null,
		username: user.username ?? null
	});
}

export async function parseBody<T extends z.ZodType>(
	request: Request,
	schema: T
): Promise<z.output<T>> {
	const result = schema.safeParse(await request.json().catch(() => null));
	if (!result.success) error(400, result.error.message);
	return result.data;
}

export { createSchema, noteSchema, roleSchema, statusSchema };
