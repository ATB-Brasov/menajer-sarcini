export type TaskStatus = 'idle' | 'working' | 'canceled' | 'finished';

export const STATUS_LABELS: Record<TaskStatus, string> = {
	idle: 'În așteptare',
	working: 'În lucru',
	canceled: 'Anulat',
	finished: 'Terminat'
};

export interface Task {
	id: number;
	title: string;
	status: TaskStatus;
	points: number;
	assigneeId: number | null;
	deadline: string | null;
	startedAt: string | null;
	finishedAt: string | null;
	createdAt: string;
}

export interface Note {
	id: number;
	taskId: number;
	authorId: number | null;
	text: string;
	createdAt: string;
}

export interface TaskWithNotes extends Task {
	notes: Note[];
}
