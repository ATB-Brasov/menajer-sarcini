export type Status = 'idle' | 'working' | 'canceled' | 'finished';

export const STATUS_LABELS: Record<Status, string> = {
	idle: 'În așteptare',
	working: 'În lucru',
	canceled: 'Anulat',
	finished: 'Terminat'
};

export interface Task {
	id: number;
	title: string;
	status: Status;
	points: number;
	assignee_id: number | null;
	deadline: string | null;
	started_at: string | null;
	finished_at: string | null;
	created_at: string;
}

/**
 * Base URL of the bot's REST API (to be served by the bot backend).
 * Configure via `.env` in web/: VITE_API_URL="http://localhost:8080"
 */
export const API_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:8080';

export async function listTasks(): Promise<Task[]> {
	const res = await fetch(`${API_URL}/tasks`);
	if (!res.ok) throw new Error(`API error: ${res.status}`);
	return res.json();
}
