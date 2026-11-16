import { describe, expect, it } from 'vitest';
import { compareTasks, telegramContextLink, type Task } from './types';

function makeTask(partial: Partial<Task> & { id: number }): Task {
	return {
		title: 't',
		description: null,
		status: 'idle',
		points: 10,
		importance: 'normal',
		kind: 'task',
		startDate: null,
		assigneeId: null,
		groupChatId: null,
		sourceMessageId: null,
		parentId: null,
		projectId: null,
		createdBy: null,
		rootKind: 'global',
		rootId: null,
		neededAssignees: null,
		requiresApproval: false,
		tags: [],
		deadline: null,
		startedAt: null,
		finishedAt: null,
		deletedAt: null,
		createdAt: '2026-01-01T00:00:00.000Z',
		...partial
	};
}

describe('compareTasks', () => {
	it('id sort is ascending by default and descending with desc', () => {
		const a = makeTask({ id: 2 });
		const b = makeTask({ id: 1 });
		expect(compareTasks(a, b, 'id', 'asc')).toBeGreaterThan(0);
		expect(compareTasks(b, a, 'id', 'asc')).toBeLessThan(0);
		expect(compareTasks(a, b, 'id', 'desc')).toBeLessThan(0);
		expect(compareTasks(b, a, 'id', 'desc')).toBeGreaterThan(0);
	});

	it('importance desc pushes high-importance tasks first', () => {
		const high = makeTask({ id: 1, importance: 'urgent' });
		const low = makeTask({ id: 2, importance: 'recommended' });
		expect(compareTasks(high, low, 'importance', 'desc')).toBeLessThan(0);
		expect(compareTasks(low, high, 'importance', 'desc')).toBeGreaterThan(0);
	});

	it('importance asc pushes low-importance tasks first', () => {
		const high = makeTask({ id: 1, importance: 'urgent' });
		const low = makeTask({ id: 2, importance: 'recommended' });
		expect(compareTasks(high, low, 'importance', 'asc')).toBeGreaterThan(0);
		expect(compareTasks(low, high, 'importance', 'asc')).toBeLessThan(0);
	});

	it('points desc sorts by most points first', () => {
		const more = makeTask({ id: 1, points: 30 });
		const less = makeTask({ id: 2, points: 10 });
		expect(compareTasks(more, less, 'points', 'desc')).toBeLessThan(0);
		expect(compareTasks(less, more, 'points', 'desc')).toBeGreaterThan(0);
	});

	it('points asc sorts by fewest points first', () => {
		const more = makeTask({ id: 1, points: 30 });
		const less = makeTask({ id: 2, points: 10 });
		expect(compareTasks(more, less, 'points', 'asc')).toBeGreaterThan(0);
		expect(compareTasks(less, more, 'points', 'asc')).toBeLessThan(0);
	});

	it('time asc puts the nearest start/deadline first', () => {
		const soon = makeTask({ id: 1, deadline: '2026-03-01T00:00:00.000Z' });
		const later = makeTask({ id: 2, startDate: '2026-09-01T00:00:00.000Z' });
		expect(compareTasks(soon, later, 'time', 'asc')).toBeLessThan(0);
		expect(compareTasks(later, soon, 'time', 'asc')).toBeGreaterThan(0);
	});

	it('time desc puts the farthest start/deadline first', () => {
		const soon = makeTask({ id: 1, deadline: '2026-03-01T00:00:00.000Z' });
		const later = makeTask({ id: 2, startDate: '2026-09-01T00:00:00.000Z' });
		expect(compareTasks(soon, later, 'time', 'desc')).toBeGreaterThan(0);
		expect(compareTasks(later, soon, 'time', 'desc')).toBeLessThan(0);
	});

	it('time sort uses the earlier of startDate and deadline', () => {
		const startsSoon = makeTask({
			id: 1,
			startDate: '2026-02-01T00:00:00.000Z',
			deadline: '2026-12-01T00:00:00.000Z'
		});
		const deadlineSoon = makeTask({
			id: 2,
			startDate: '2026-08-01T00:00:00.000Z',
			deadline: '2026-03-01T00:00:00.000Z'
		});
		expect(compareTasks(startsSoon, deadlineSoon, 'time', 'asc')).toBeLessThan(0);
	});

	it('time sort keeps undated tasks last in both directions', () => {
		const dated = makeTask({ id: 1, deadline: '2026-03-01T00:00:00.000Z' });
		const undated = makeTask({ id: 2 });
		expect(compareTasks(dated, undated, 'time', 'asc')).toBeLessThan(0);
		expect(compareTasks(undated, dated, 'time', 'asc')).toBeGreaterThan(0);
		expect(compareTasks(dated, undated, 'time', 'desc')).toBeLessThan(0);
		expect(compareTasks(undated, dated, 'time', 'desc')).toBeGreaterThan(0);
	});

	it('relevance sort orders by importance then nearest time then id', () => {
		const highSoon = makeTask({
			id: 1,
			importance: 'urgent',
			deadline: '2026-03-01T00:00:00.000Z'
		});
		const normalLater = makeTask({
			id: 2,
			importance: 'normal',
			deadline: '2026-09-01T00:00:00.000Z'
		});
		const importanceTie = makeTask({
			id: 3,
			importance: 'urgent',
			deadline: '2026-12-01T00:00:00.000Z'
		});
		expect(compareTasks(highSoon, normalLater, 'relevance')).toBeLessThan(0);
		expect(compareTasks(highSoon, importanceTie, 'relevance')).toBeLessThan(0);
	});

	it('sorts a mixed list deterministically', () => {
		const tasks = [
			makeTask({ id: 1, importance: 'recommended' }),
			makeTask({ id: 2, importance: 'urgent', deadline: '2026-12-01T00:00:00.000Z' }),
			makeTask({ id: 3, importance: 'urgent', deadline: '2026-03-01T00:00:00.000Z' }),
			makeTask({ id: 4, importance: 'normal' })
		];
		const sorted = [...tasks].sort((a, b) => compareTasks(a, b, 'relevance'));
		expect(sorted.map((t) => t.id)).toEqual([3, 2, 4, 1]);
	});
});

describe('telegramContextLink', () => {
	it('builds a t.me/c link from a supergroup chat id', () => {
		const link = telegramContextLink(
			makeTask({ id: 1, groupChatId: -1001234567890, sourceMessageId: 42 })
		);
		expect(link).toBe('https://t.me/c/1234567890/42');
	});

	it('returns null without a chat, without a message, or for plain groups', () => {
		expect(telegramContextLink(makeTask({ id: 1 }))).toBeNull();
		expect(telegramContextLink(makeTask({ id: 1, groupChatId: -1001234567890 }))).toBeNull();
		// plain `group` chats have no jumpable message links
		expect(
			telegramContextLink(makeTask({ id: 1, groupChatId: -483727, sourceMessageId: 1 }))
		).toBeNull();
	});
});
