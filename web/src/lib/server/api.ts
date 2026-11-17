import { json, error } from '@sveltejs/kit';
import { z } from 'zod';
import { getAuthorizedUser } from '$lib/server/auth';
import { ServiceError, TaskService } from '$lib/server/core/services';
import { createDb } from '$lib/server/db';
import type { Volunteer } from '$lib/types';

const createSchema = z.object({
	title: z.string().trim().min(1).max(200),
	description: z.string().trim().max(4000).optional(),
	importance: z.enum(['recommended', 'normal', 'priority', 'urgent']).optional(),
	kind: z.enum(['task', 'event']).optional(),
	startDate: z.string().datetime({ offset: true }).nullable().optional(),
	deadline: z.string().datetime({ offset: true }).nullable().optional(),
	parentId: z.number().int().positive().nullable().optional(),
	projectId: z.number().int().positive().nullable().optional(),
	departmentId: z.number().int().positive().nullable().optional(),
	neededAssignees: z.number().int().positive().nullable().optional(),
	requiresApproval: z.boolean().optional(),
	bonus: z.number().int().min(0).max(1000).optional(),
	tags: z.array(z.string().trim().min(1).max(50)).max(20).optional(),
	assigneeIds: z.array(z.number().int().positive()).max(50).optional()
});

const taskPatchSchema = z.object({
	title: z.string().trim().min(1).max(200).optional(),
	description: z.string().trim().max(4000).nullable().optional(),
	status: z.enum(['idle', 'working', 'canceled', 'finished', 'stale']).optional(),
	importance: z.enum(['recommended', 'normal', 'priority', 'urgent']).optional(),
	kind: z.enum(['task', 'event']).optional(),
	startDate: z.string().datetime({ offset: true }).nullable().optional(),
	deadline: z.string().datetime({ offset: true }).nullable().optional(),
	neededAssignees: z.number().int().positive().nullable().optional(),
	requiresApproval: z.boolean().optional(),
	bonus: z.number().int().min(0).max(1000).optional(),
	tags: z.array(z.string().trim().min(1).max(50)).max(20).nullable().optional(),
	projectId: z.number().int().positive().nullable().optional(),
	assigneeIds: z.array(z.number().int().positive()).max(50).optional()
});

const noteSchema = z.object({
	text: z.string().trim().min(1).max(2000)
});

const roleSchema = z.object({
	role: z.enum(['owner', 'administrator', 'member'])
});

const loginSchema = z.object({
	identifier: z.string().trim().min(1).max(200),
	password: z.string().min(1).max(200)
});

const changePasswordSchema = z.object({
	currentPassword: z.string().min(1).max(200).optional(),
	newPassword: z.string().min(8).max(200)
});

const forgotPasswordSchema = z.object({
	identifier: z.string().trim().min(1).max(200)
});

const resetPasswordSchema = z.object({
	identifier: z.string().trim().min(1).max(200),
	code: z
		.string()
		.trim()
		.regex(/^\d{6}$/, 'Codul are 6 cifre'),
	newPassword: z.string().min(8).max(200)
});

const accountSchema = z.object({
	email: z.string().trim().min(3).max(200),
	firstName: z.string().trim().min(1).max(100).optional(),
	lastName: z.string().trim().max(100).optional(),
	role: z.enum(['owner', 'administrator', 'member']).optional()
});

const activeSchema = z.object({
	active: z.boolean()
});

const widgetSchema = z.object({
	user: z.object({
		id: z.number().int().positive(),
		first_name: z.string().optional(),
		last_name: z.string().optional(),
		username: z.string().optional(),
		photo_url: z.string().optional(),
		auth_date: z.number().int(),
		hash: z.string()
	})
});

const groupSchema = z.object({
	chatId: z
		.number()
		.int()
		.refine((n) => n !== 0, 'Chat ID trebuie să fie diferit de 0'),
	title: z.string().trim().min(1).max(200).optional()
});

const groupPatchSchema = z
	.object({
		department: z.string().trim().max(200).nullable().optional(),
		defaultTags: z.string().trim().max(500).nullable().optional(),
		defaultProjectId: z.number().int().positive().nullable().optional(),
		linkKind: z.enum(['org', 'department', 'project']).optional(),
		linkId: z.number().int().positive().nullable().optional()
	})
	.refine(
		(p) =>
			p.linkKind === undefined ||
			p.linkKind === 'org' ||
			(typeof p.linkId === 'number' && p.linkId > 0),
		{ message: 'Pentru departament/proiect alege și ținta legăturii' }
	);

const projectSchema = z.object({
	title: z.string().trim().min(1).max(200),
	description: z.string().trim().max(2000).optional()
});

const projectPatchSchema = z.object({
	title: z.string().trim().min(1).max(200).optional(),
	description: z.string().trim().max(2000).nullable().optional(),
	status: z.enum(['active', 'archived']).optional(),
	scope: z.enum(['global', 'department']).optional()
});

const projectDeptSchema = z.object({
	departmentId: z.number().int().positive()
});

const departmentSchema = z.object({
	name: z.string().trim().min(1).max(100)
});

const departmentPatchSchema = z.object({
	name: z.string().trim().min(1).max(100).optional()
});

const memberRefSchema = z.object({
	volunteerId: z.number().int().positive()
});

const suggestionSchema = z.object({
	targetKind: z.enum(['global', 'department', 'project']),
	targetId: z.number().int().positive().nullable()
});

const decisionSchema = z.object({
	accept: z.boolean()
});

const shareSchema = z.object({
	departmentId: z.number().int().positive()
});

const overrideTargetShape = {
	scopeKind: z.enum(['department', 'project', 'tag']),
	scopeId: z.number().int().positive().nullable().optional(),
	tag: z.string().trim().min(1).max(100).nullable().optional()
};
const overrideRefine = (p: { scopeKind: string; scopeId?: number | null; tag?: string | null }) =>
	p.scopeKind === 'tag' ? !!p.tag : p.scopeId != null;

const overrideTargetSchema = z
	.object(overrideTargetShape)
	.refine(overrideRefine, { message: 'Alege scopul și valoarea' });

const overrideSetSchema = z
	.object({ ...overrideTargetShape, mode: z.enum(['all', 'none']) })
	.refine(overrideRefine, { message: 'Alege scopul și valoarea' });

const tagCreateSchema = z.object({
	name: z.string().trim().min(1).max(100),
	scopeKind: z.enum(['global', 'department', 'project']),
	scopeId: z.number().int().positive().nullable().optional()
});

const depSchema = z.object({
	blockedById: z.number().int().positive()
});

const promoteSchema = z.object({
	volunteerId: z.number().int().positive()
});

export function getService(): TaskService {
	return new TaskService(createDb());
}

const ERROR_STATUS: Record<ServiceError['code'], number> = {
	task_not_found: 404,
	volunteer_not_found: 404,
	group_not_found: 404,
	department_not_found: 404,
	department_in_use: 409,
	suggestion_exists: 409,
	suggestion_not_found: 404,
	invalid_target: 400,
	tag_exists: 409,
	project_not_found: 404,
	project_archived: 409,
	not_assignee: 403,
	forbidden: 403,
	account_disabled: 403,
	invalid_credentials: 401,
	invalid_password: 400,
	invalid_code: 400,
	task_not_idle: 409,
	task_not_working: 409,
	approval_required: 409,
	task_full: 409,
	not_curated: 409,
	not_candidate: 409,
	subtasks_open: 409,
	dependency_cycle: 409,
	subtask_depth: 400,
	invalid_points: 400,
	email_taken: 409,
	already_linked: 409,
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
 * stateless callers. Creates/refreshes the account and rejects disabled ones.
 */
export async function requireVolunteer(request: Request, locals?: App.Locals): Promise<Volunteer> {
	if (locals?.volunteer) return locals.volunteer;

	const user = getAuthorizedUser(request);
	if (!user) error(401, 'Neautorizat');
	return getService().findOrCreateByTelegram({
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

export {
	createSchema,
	taskPatchSchema,
	noteSchema,
	roleSchema,
	loginSchema,
	changePasswordSchema,
	forgotPasswordSchema,
	resetPasswordSchema,
	accountSchema,
	activeSchema,
	widgetSchema,
	groupSchema,
	groupPatchSchema,
	projectSchema,
	projectPatchSchema,
	projectDeptSchema,
	departmentSchema,
	departmentPatchSchema,
	memberRefSchema,
	suggestionSchema,
	decisionSchema,
	shareSchema,
	overrideTargetSchema,
	overrideSetSchema,
	tagCreateSchema,
	depSchema,
	promoteSchema
};
