/**
 * Robotyaga foundation: audit + tag-registry seed (spec §8, decision D17).
 *
 * The DDL and code-critical backfills (org row, created_by, root level,
 * project leads) live in migration 0013 and run at boot. This script owns
 * the transforms that don't belong in SQL:
 *  - seeds the global tag registry from live task tags (comma splitting),
 *  - audits the post-migration invariants and prints a row-count report.
 *
 * Usage (dry-run by default — prints what would change and audits):
 *   npm run db:robotyaga
 *   npm run db:robotyaga -- --db file:data/atbot.db
 *   npm run db:robotyaga -- --migrate       # apply drizzle migrations first
 *   npm run db:robotyaga -- --apply         # actually seed the tags
 *
 * Exit code: 0 when every invariant holds, 1 when violations are found.
 */
import { createClient, type Client } from '@libsql/client';
import { runMigrations } from '../src/lib/server/db/migrate';
import { taskRootKinds, volunteerRoles, type ScopeKind } from '../src/lib/server/db/schema';

// --- CLI -------------------------------------------------------------------

const argv = process.argv.slice(2);
const apply = argv.includes('--apply');
const migrateFirst = argv.includes('--migrate');
const dbArgIndex = argv.indexOf('--db');
const dbUrl =
	dbArgIndex !== -1 ? argv[dbArgIndex + 1] : (process.env.DATABASE_URL ?? 'file:data/atbot.db');

if (!dbUrl) {
	console.error('No database path. Pass --db <url> or set DATABASE_URL.');
	process.exit(2);
}

// --- helpers ---------------------------------------------------------------

type Row = Record<string, unknown>;

interface Report {
	lines: string[];
	violations: string[];
}

function add(report: Report, line: string): void {
	report.lines.push(line);
}

function violate(report: Report, line: string): void {
	report.violations.push(line);
}

async function all(client: Client, sql: string, args: unknown[] = []): Promise<Row[]> {
	const res = await client.execute({ sql, args: args as never });
	return res.rows as unknown as Row[];
}

async function count(client: Client, sql: string, args: unknown[] = []): Promise<number> {
	const rows = await all(client, sql, args);
	return Number(rows[0]?.n ?? 0);
}

// --- checks ----------------------------------------------------------------

async function audit(client: Client, report: Report): Promise<void> {
	// 1. Migration state: the org row and every org-owned table exist.
	const orgs = await all(client, 'SELECT id, name FROM organisations ORDER BY id');
	if (orgs.length === 0) violate(report, 'organisations: no row — migration 0013 not applied?');
	else add(report, `organisations: ${orgs.map((o) => `#${o.id} «${String(o.name)}»`).join(', ')}`);

	// 2. Role values must match the schema enum (catches a pre-rename DB).
	const roleSet = new Set<string>(volunteerRoles);
	const byRole = await all(client, 'SELECT role, count(*) AS n FROM volunteers GROUP BY role');
	for (const r of byRole) {
		const role = String(r.role);
		if (!roleSet.has(role))
			violate(report, `volunteers: unknown role «${role}» (update data / migration)`);
		add(report, `members by role: ${role} = ${String(r.n)}`);
	}

	// 3. Root-level invariants (spec §5).
	const tasks = await count(client, 'SELECT count(*) AS n FROM tasks WHERE deleted_at IS NULL');
	const projectRoots = await count(
		client,
		"SELECT count(*) AS n FROM tasks WHERE root_kind = 'project'"
	);
	add(
		report,
		`tasks (live): ${tasks} — root: ${projectRoots} project, ${tasks - projectRoots} global`
	);

	const badRoot = await count(
		client,
		`SELECT count(*) AS n FROM tasks
		 WHERE (root_kind = 'project' AND (root_id IS NULL OR root_id != project_id))
		    OR (root_kind = 'department' AND (root_id IS NULL OR project_id IS NOT NULL))
		    OR (root_kind NOT IN (${taskRootKinds.map(() => '?').join(',')}))
		    OR (root_kind = 'global' AND root_id IS NOT NULL)`,
		taskRootKinds
	);
	if (badRoot > 0) violate(report, `tasks: ${badRoot} row(s) with inconsistent root level`);

	// 4. Authorship (decision D2): legacy rows owned by the owner, if one exists.
	const ownerless = await count(
		client,
		`SELECT count(*) AS n FROM volunteers WHERE role = 'owner'`
	);
	const noAuthor = await count(
		client,
		'SELECT count(*) AS n FROM tasks WHERE created_by IS NULL AND deleted_at IS NULL'
	);
	if (noAuthor > 0) {
		if (ownerless === 0)
			violate(report, `tasks: ${noAuthor} live task(s) without created_by and no owner to backfill`);
		else add(report, `tasks without created_by: ${noAuthor} (backfill needs migration 0013 re-run or owner)`); // prettier-ignore
	} else {
		add(report, 'tasks: every live task has created_by');
	}

	// 5. Leads seed vs projects.
	const projects = await count(client, 'SELECT count(*) AS n FROM projects');
	const withCreator = await count(
		client,
		'SELECT count(*) AS n FROM projects WHERE created_by IS NOT NULL'
	);
	const leads = await count(client, 'SELECT count(*) AS n FROM project_leads');
	add(report, `projects: ${projects} (${withCreator} with creator) — project_leads rows: ${leads}`);
	if (leads < withCreator) violate(report, `project_leads: ${withCreator - leads} project(s) missing their seeded lead`); // prettier-ignore

	// 6. Membership: the copy from project_followers happens when the code
	// switches over — report the gap so it isn't forgotten.
	const followers = await count(client, 'SELECT count(*) AS n FROM project_followers');
	const members = await count(client, 'SELECT count(*) AS n FROM project_members');
	add(
		report,
		`project membership: ${members} member row(s) vs ${followers} legacy follower row(s)` +
			(members < followers ? ' (copy pending with the membership switch)' : '')
	);

	// 7. Telegram identity uniqueness per org (spec §1).
	const dupTelegram = await all(
		client,
		`SELECT org_id, telegram_id, count(*) AS n FROM volunteers
		 WHERE telegram_id IS NOT NULL GROUP BY org_id, telegram_id HAVING n > 1`
	);
	for (const d of dupTelegram)
		violate(report, `volunteers: telegram ${String(d.telegram_id)} appears ${String(d.n)}× in org ${String(d.org_id)}`); // prettier-ignore

	// 8. Tag registry state.
	const registry = await count(client, 'SELECT count(*) AS n FROM tags');
	add(report, `tags registry: ${registry} row(s)`);
}

// --- tag seed --------------------------------------------------------------

/** Distinct trimmed tags on live tasks (the registry's source vocabulary). */
async function liveTagNames(client: Client): Promise<string[]> {
	const rows = await all(client, "SELECT tags FROM tasks WHERE deleted_at IS NULL AND tags IS NOT NULL AND tags != ''"); // prettier-ignore
	const names = new Set<string>();
	for (const row of rows) {
		for (const part of String(row.tags).split(',')) {
			const name = part.trim();
			if (name) names.add(name);
		}
	}
	return [...names].sort();
}

async function seedTags(client: Client, report: Report): Promise<void> {
	const wanted = await liveTagNames(client);
	if (wanted.length === 0) {
		add(report, 'tag seed: no live task tags found');
		return;
	}
	const existing = new Set(
		(await all(client, "SELECT name FROM tags WHERE scope_kind = 'global' AND scope_id = 0")).map(
			(r) => String(r.name)
		)
	);
	const missing = wanted.filter((n) => !existing.has(n));
	if (missing.length === 0) {
		add(report, `tag seed: registry already holds all ${wanted.length} live tag name(s)`);
		return;
	}
	if (!apply) {
		add(report, `tag seed (dry-run): would insert ${missing.length} global tag(s): ${missing.join(', ')}`); // prettier-ignore
		add(report, '  re-run with --apply to write them');
		return;
	}
	const now = new Date().toISOString();
	let inserted = 0;
	for (const name of missing) {
		const res = await client.execute({
			sql: `INSERT INTO tags (org_id, name, scope_kind, scope_id, created_at)
				  VALUES (?, ?, ?, 0, ?) ON CONFLICT DO NOTHING`,
			args: [1, name, 'global' satisfies ScopeKind, now]
		});
		inserted += res.rowsAffected;
	}
	add(report, `tag seed: inserted ${inserted} global tag(s): ${missing.join(', ')}`);
}

// --- main ------------------------------------------------------------------

async function main(): Promise<void> {
	if (migrateFirst) {
		console.log(`[robotyaga-migrate] applying drizzle migrations to ${dbUrl}…`);
		await runMigrations(dbUrl);
	}
	const client = createClient({ url: dbUrl });
	const report: Report = { lines: [], violations: [] };
	add(report, `database: ${dbUrl}${apply ? ' (apply mode)' : ' (dry-run)'}`);
	try {
		const foundation = await all(
			client,
			"SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'organisations'"
		);
		if (foundation.length === 0) {
			violate(
				report,
				'migration 0013 (robotyaga_foundation) not applied yet — re-run with --migrate or boot the app'
			);
		} else {
			await audit(client, report);
			await seedTags(client, report);
		}
	} finally {
		client.close();
	}

	console.log(`\nRobotyaga foundation report — ${dbUrl}`);
	for (const line of report.lines) console.log(`  ${line}`);
	if (report.violations.length > 0) {
		console.error('\nVIOLATIONS:');
		for (const v of report.violations) console.error(`  ✗ ${v}`);
		process.exit(1);
	}
	console.log('\nAll invariants hold.');
}

main().catch((err) => {
	console.error('[robotyaga-migrate] failed:', err);
	process.exit(2);
});
