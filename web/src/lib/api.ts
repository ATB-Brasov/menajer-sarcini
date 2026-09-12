import { getInitData } from '$lib/telegram';
import {
	STATUS_LABELS,
	ROLE_LABELS,
	volunteerName,
	isAdmin,
	formatDate,
	type Note,
	type Task,
	type TaskStatus,
	type TaskWithNotes,
	type Volunteer,
	type VolunteerRole
} from '$lib/types';

/**
 * Base URL of the REST API. In dev the Vite proxy forwards `/api` to the
 * same SvelteKit server, so an empty base works everywhere.
 */
export const API_URL = import.meta.env.VITE_API_URL ?? '';

/**
 * Dev-only impersonation id. Empty unless VITE_DEV_USER_ID is set, so a plain
 * browser doesn't silently authenticate as some leftover user.
 */
export const DEV_USER_ID = import.meta.env.DEV ? (import.meta.env.VITE_DEV_USER_ID ?? '') : '';

export class ApiError extends Error {
	constructor(
		public status: number,
		public code: string,
		message: string
	) {
		super(message);
	}
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
	const headers = new Headers(init.headers);
	headers.set('content-type', 'application/json');

	const initData = getInitData();
	if (initData) {
		headers.set('authorization', `tma ${initData}`);
	} else if (DEV_USER_ID) {
		// plain browser in dev: impersonate the volunteer set in VITE_DEV_USER_ID
		headers.set('x-dev-user-id', DEV_USER_ID);
	}

	const res = await fetch(`${API_URL}${path}`, { ...init, headers });
	const body = (await res.json().catch(() => null)) as
		{ error?: string; message?: string } | T | null;

	if (!res.ok) {
		const err = body as { error?: string; message?: string } | null;
		throw new ApiError(res.status, err?.error ?? 'unknown', err?.message ?? res.statusText);
	}
	return body as T;
}

export const api = {
	listTasks: () => request<Task[]>('/api/tasks'),

	getTask: (id: number) => request<TaskWithNotes>(`/api/tasks/${id}`),

	createTask: (title: string, points = 1, description?: string) =>
		request<Task>('/api/tasks', {
			method: 'POST',
			body: JSON.stringify({ title, points, description })
		}),

	updateTask: (
		id: number,
		patch: {
			title?: string;
			description?: string | null;
			points?: number;
			deadline?: string | null;
		}
	) =>
		request<Task>(`/api/tasks/${id}`, {
			method: 'PATCH',
			body: JSON.stringify(patch)
		}),

	acceptTask: (id: number) => request<Task>(`/api/tasks/${id}/accept`, { method: 'POST' }),

	finishTask: (id: number) => request<Task>(`/api/tasks/${id}/finish`, { method: 'POST' }),

	cancelTask: (id: number) =>
		request<Task>(`/api/tasks/${id}`, {
			method: 'PATCH',
			body: JSON.stringify({ status: 'canceled' })
		}),

	addNote: (id: number, text: string) =>
		request<Note>(`/api/tasks/${id}/notes`, {
			method: 'POST',
			body: JSON.stringify({ text })
		}),

	getPoints: () => request<{ points: number }>('/api/me/points'),

	me: () => request<Volunteer>('/api/me'),

	listVolunteers: () => request<Volunteer[]>('/api/volunteers'),

	setRole: (id: number, role: VolunteerRole) =>
		request<Volunteer>(`/api/volunteers/${id}`, {
			method: 'PATCH',
			body: JSON.stringify({ role })
		}),

	/** Exchanges Telegram initData (or the dev header) for a session cookie. */
	establishSession: () => request<Volunteer>('/api/auth/telegram', { method: 'POST' }),

	logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' })
};

export { STATUS_LABELS, ROLE_LABELS, volunteerName, isAdmin, formatDate };
export type { Task, TaskStatus, TaskWithNotes, Note, Volunteer, VolunteerRole };
