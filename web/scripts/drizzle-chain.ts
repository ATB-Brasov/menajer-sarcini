/**
 * Chains a hand-written migration into drizzle's meta/ without drizzle-kit:
 * for data-only migrations (no schema diff, so `drizzle-kit generate` says
 * "no changes") drizzle still needs a snapshot + journal entry, otherwise
 * `check` fails and the next `generate` would drift.
 *
 * Usage (from web/):
 *   npx tsx scripts/drizzle-chain.ts <tag> [<sql-file>] [--rename-table old=new]
 *     tag      e.g. 0015_project_membership (must exist as drizzle/<tag>.sql)
 *     sql-file optional: content written to drizzle/<tag>.sql if missing
 *     --rename-table moves a table entry in the copied snapshot (the SQL must
 *                    itself contain the ALTER ... RENAME statement)
 *
 * The new snapshot is a copy of the latest one with a fresh id/prevId; the
 * schema itself is unchanged by definition (that is why you are here) — except
 * for --rename-table, which moves the entry and rewrites its name.
 */
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [tag, sqlFile] = process.argv.slice(2);
if (!tag || !/^\d{4}_[a-z0-9_]+$/.test(tag)) {
	console.error('usage: tsx scripts/drizzle-chain.ts <NNNN_snake_tag> [<sql-file>]');
	process.exit(2);
}

const dir = 'drizzle';
const meta = join(dir, 'meta');
const journalPath = join(meta, '_journal.json');
const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as {
	entries: { idx: number; version: string; when: number; tag: string; breakpoints: boolean }[];
};

if (journal.entries.some((e) => e.tag === tag)) {
	console.error(`journal already has ${tag}`);
	process.exit(1);
}

// Latest snapshot = the one the previous journal entry points at.
const prevTag = journal.entries[journal.entries.length - 1].tag;
const prevSnapshotFile = `${prevTag.split('_')[0]}_snapshot.json`;
const prev = JSON.parse(readFileSync(join(meta, prevSnapshotFile), 'utf8'));

const sqlPath = join(dir, `${tag}.sql`);
if (!existsSync(sqlPath)) {
	if (!sqlFile) {
		console.error(`${sqlPath} does not exist — pass the source .sql to copy from`);
		process.exit(1);
	}
	writeFileSync(sqlPath, readFileSync(sqlFile, 'utf8'));
	console.log(`wrote ${sqlPath}`);
}

const snapshot = { ...prev, id: randomUUID(), prevId: prev.id };

// Optional table rename: move the entry, rewrite the stored table name, and
// retarget the table's own FK `tableFrom` (SQLite keeps constraint names, but
// the owning side of the reference is now the new table).
const renameIdx = process.argv.indexOf('--rename-table');
if (renameIdx !== -1) {
	const spec = process.argv[renameIdx + 1] ?? '';
	const [oldName, newName] = spec.split('=');
	if (!oldName || !newName || !(snapshot.tables as Record<string, unknown>)[oldName]) {
		console.error(`--rename-table needs old=new with an existing table (got "${spec}")`);
		process.exit(1);
	}
	const table = (snapshot.tables as Record<string, Record<string, unknown>>)[oldName];
	delete (snapshot.tables as Record<string, unknown>)[oldName];
	for (const fk of Object.values(
		(table.foreignKeys ?? {}) as Record<string, Record<string, unknown>>
	)) {
		if (fk.tableFrom === oldName) fk.tableFrom = newName;
	}
	(snapshot.tables as Record<string, unknown>)[newName] = { ...table, name: newName };
	console.log(`renamed snapshot table ${oldName} → ${newName}`);
}

const snapshotFile = `${tag.split('_')[0]}_snapshot.json`;
writeFileSync(join(meta, snapshotFile), JSON.stringify(snapshot, null, 2) + '\n');

journal.entries.push({
	idx: journal.entries[journal.entries.length - 1].idx + 1,
	version: journal.version,
	when: Date.now(),
	tag,
	breakpoints: true
});
writeFileSync(journalPath, JSON.stringify(journal, null, 2) + '\n');

console.log(`chained ${tag}: snapshot ${snapshotFile} (prevId ${prev.id}) + journal entry`);
