# ATBot — Product Overview & Task Model v2 Plan (Revision 3)

*Document purpose: a self-contained description of the product and the plan for
the upcoming task-model improvements, written so it can be reviewed by humans
or other LLMs without access to the codebase.*

*Revision note: Revision 2 superseded the original v2 draft, folding in a
review pass against the live codebase plus a design discussion that added
assignment capacity/curation, a task/event distinction, and a separate
`projects` coordination layer. Revision 3 folds in the product owner's ruling
on subtask economics: subtasks are independent tasks that pay their own
points to their own finisher, parents earn nothing from children, and parent
completion is hard-gated on subtask completion (see 2.5/2.6). Where a
revision changes an earlier decision, that's called out explicitly rather
than silently overwritten.*

---

## 1. Product

**ATBot** is a task tracker for a volunteer organization, delivered as a
Telegram bot plus a Telegram Mini App (web dashboard).

- **Users**: volunteers of a single organization. Roles: `owner` (bootstrap
  account), `admin`, `volunteer`. UI language is **Romanian** throughout.
- **Entry points**:
  - **Telegram bot** (grammY, long polling) — used inside group chats:
    creating tasks (`/sarcina_noua`, optionally replying to a message which
    becomes the description), listing (`/sarcini`), task details
    (`/sarcina_<id>` shortcuts), accepting/finishing, role management
    (`/promoveaza`, `/degradeaza`), group registration (`/setgrup`, `/grupe`),
    roster sync (`/sync`).
  - **Mini App** (SvelteKit + Svelte 5 runes, Tailwind v4) — the main
    dashboard: personal stats, task lists with filters/pagination, one-tap
    accept/finish, task detail + admin edit form, volunteer administration
    (create accounts with temp passwords), group management, account settings.
- **Auth**: volunteers have internal accounts. Login via Telegram Mini App
  initData (signed by the bot token), Telegram Login Widget, or email/username
  + password (scrypt). Sessions are server-side with cookie tokens. Accounts
  can be deactivated (revokes sessions).
- **Gamification**: volunteers earn points for finishing tasks; points are
  shown on the dashboard and in `/voluntari`.
  - **Why points exist (product rationale):** they give an *objective,
    auditable qualification* of a volunteer's participation, so the board can
    pick «Voluntarul lunii» and evaluate participation without guessing. The
    structure (urgency-weighted base, deadline-aware bonus, per-task ledger)
    exists so the numbers reflect **responsibility and reliability**, not raw
    activity volume — a generic "points" field can't distinguish someone who
    reliably takes urgent, deadline-bound work from someone who cherry-picks
    easy tasks. Points *guide* the evaluation; the board makes the final call
    and can adjust subjectively — the system's job is to make that evaluation
    easy and evidence-based, which is why the ledger (2.8.2) and per-task
    attribution matter more than any single number.

### Tech stack

| Layer | Choice |
|---|---|
| Server | SvelteKit 2 (adapter-node), grammY bot in `init()` |
| DB | SQLite via libsql (local file or Turso), Drizzle ORM, hand-written SQL migrations |
| Validation | zod schemas per route |
| Tests | Vitest (service-level, 45 tests today), migrations tested against seeded DBs |
| Web UI | Svelte 5 runes, Tailwind v4 with Telegram `themeParams` as CSS variables |

### Current task model (v1)

`tasks`: `id, title, description, status(idle|working|canceled|finished),
points(int, default 1), assigneeId → volunteers, groupChatId, deadline,
startedAt, finishedAt, createdAt`.

- One assignee max; `points` is a free-form integer set at creation and
  awarded in full to the assignee on finish.
- `startedAt`/`finishedAt` are timestamps recorded automatically.
- Notes (comments) attach to tasks.
- `groups` already has `department` and `defaultTags` columns (migration
  `0004`), unused by any feature yet — this reduces the Phase 2 tags work
  below.

---

## 2. Task Model v2 — Decisions

| Topic | Decision |
|---|---|
| Points | Formula-driven base + admin manual bonus. Base from urgency; admins may add an extra bonus on top. All values multiples of 5. |
| Multi-assignee points | Full points to each assignee (no splitting). |
| Blocked-by enforcement | Soft warning — show a warning, don't refuse the accept. |
| Assignment capacity | Admin sets `neededAssignees` per task (nullable = uncapped, matches today's open-claim behavior). |
| Assignment curation | Admin sets `requiresApproval` per task; when true, volunteers raise a hand and the admin picks from the pool instead of instant-claiming. |
| Manual "start" action | **Removed.** `idle → working` fires automatically on confirmed assignment (task-kind) or at the scheduled start time (event-kind) — see 2.2/2.3. |
| Subtask depth | Capped at one level, enforced in the data model (not just the UI). |
| Subtask points | **Independent.** Every task — parent or subtask — pays its own worth to its own finisher; no points ever flow from a child to the parent's assignees. |
| Parent completion | **Hard-gated**: a parent cannot be marked finished while any of its subtasks is still open (server-enforced). |
| Task/event distinction | `tasks.kind: 'task' | 'event'`, default `'task'`. Changes date-field semantics, early-bonus eligibility, and reminder anchoring. |
| Coordination above tasks | New `projects` entity (follow/filter/notify), separate from task hierarchy and from points entirely. |
| Scope | All additions (recurring, ledger, tags, reminders, candidate pool) are wanted; phased rollout, core first. |

### 2.1 Urgency

- Enum: `low | normal | high` (RO: *scăzută / normală / urgentă*), default
  `normal`.
- Drives the points base and card styling (high/urgent get accent/red-tinted
  badges). Filterable.

### 2.2 Task kind: deliverable vs. appointment

Two task shapes turned out to need different date semantics — a design
task's `startDate` is a soft planning aid ("don't start before March 1"),
while a workshop's `startDate` is a literal appointment time. The two can't
be told apart just by which date fields are filled in (a deliverable can
also have a start date), so this needs an explicit field.

- `tasks.kind: 'task' | 'event'`, default `'task'`. Deliberately a plain
  two-value field, not an open enum — a third shape isn't in evidence yet.
- **`kind = 'task'`** (deliverable, e.g. "creează afișul pentru Instagram"):
  - `startDate` is display-only, no hard rules (unchanged from the original
    plan).
  - `deadline` is the due date; `earlyBonus` applies (finishing before
    `deadline`).
  - Status flips `idle → working` immediately when an assignee is confirmed
    (see 2.3) — there's no meaningful gap between "chosen" and "working" for
    most deliverables, so requiring a separate manual "start" click maps to
    nothing real.
- **`kind = 'event'`** (appointment, e.g. "atelier de reciclare — organizator"):
  - `startDate` is the actual scheduled start time; `deadline` functions as
    the event's end / latest-acceptable-completion time.
  - `earlyBonus` does **not** apply — you can't attend a workshop early, so
    finishing "before the deadline" carries no achievement meaning here.
  - Status flips `idle → working` at the scheduled `startDate`, via the same
    periodic job that will handle deadline reminders (2.8.4), not on
    assignment — being assigned to attend next month's workshop isn't
    "in progress" today.
- Only affects form labels/copy, `earlyBonus` eligibility, and which date
  the reminder job anchors to. Does **not** affect capacity/curation (2.3)
  — an event can be open-capacity (public workshop, first-come) or curated
  (limited invited seats), same as a deliverable can be either.

> **Open question:** between "assignee confirmed" and "event's `startDate`
> arrives," an event-kind task has committed assignees but status is still
> `idle`. Is `idle`/`working` granular enough for the UI (badges/filters
> would need to check assignee count, not just raw status, for events), or
> do we want a third status value for "confirmed, not yet started"? See
> open question 3.

### 2.3 Assignment: capacity and curation

Replaces the original "multiple assignees" section — the discussion
surfaced that "how many people" and "does the admin pick" are two
independent axes, not one.

- `task_assignees(task_id, volunteer_id)` join table, as originally planned
  (existing single assignees migrated into rows).
- `tasks.neededAssignees`: nullable int.
  - `NULL` = uncapped, open to anyone (extends today's single-claim
    behavior to multiple people — the common case, so it's the default with
    no new decision for most admins).
  - A number = capacity-gated.
- `tasks.requiresApproval`: boolean, default `false`. Orthogonal to
  capacity — a 3-person shift can be first-come-first-served (capacity set,
  no curation), while a 1-person design task can require the PR lead to
  pick from a pool (capacity 1, curated). Neither implies the other.
- `task_candidates(task_id, volunteer_id, created_at)`: the "raise a hand"
  pool. This **absorbs what the original plan filed as a separate,
  Phase-3 "hand-raise" feature** — it turned out to be the same mechanism
  as curated assignment, not an add-on to it, so it's pulled into core.
  - `requiresApproval = false` and a slot open → claiming inserts directly
    into `task_assignees` (today's behavior, unchanged for the common case).
  - `requiresApproval = true` → claiming inserts into `task_candidates`
    instead; an admin promotes candidates into `task_assignees` up to
    `neededAssignees` (or freely, if uncapped-but-curated — e.g. an admin
    who wants to personally approve everyone joining a crew even without a
    hard cap).
  - Capacity-gated **without** curation, once full: further claims are
    rejected outright for Phase 1 (see Out of scope — no waitlist yet).
- **Any** assignee can mark a task finished; **every** assignee receives the
  full award on finish (unchanged from the original plan).
- UI: overlapping initial chips instead of a single avatar; a distinct
  "N people interested" affordance for curated tasks with a pending pool.

*Task shapes this is meant to cover, for reference:*
| Task | Capacity | Curated? | Kind |
|---|---|---|---|
| Instagram post design | 1 | yes (PR lead picks) | task |
| Sort donations at warehouse | uncapped | no | task |
| Workshop (attendee) | uncapped or capped | either | event |
| Weekly reception shift (recurring) | fixed N | usually no | event |

### 2.4 Dependencies (blocked-by)

- Edge table `task_deps(task_id, blocked_by_id)`. Cycles rejected at creation.
- **Soft warning**: cards show a "blocată de #N" badge (warning tint);
  accepting is allowed but asks for confirmation ("Sarcina #N nu e încă
  terminată. Accepti oricum?"). Nothing is enforced server-side beyond cycle
  prevention.

### 2.5 Subtasks (work breakdown)

- `parentId` self-reference on tasks — **capped at one level, enforced in
  the data model**, not just the UI. This is a change from the original
  draft, which allowed unlimited depth with the UI only rendering one
  level; that combination left grandchildren as valid-but-invisible data
  with an ambiguous points contribution.
  - Enforced by two invariants at create/edit time: a task cannot have
    `parentId` set if that parent itself has a `parentId`; a task cannot have
    `parentId` set if it already has children of its own.
  - Subtasks are for breaking one deliverable into independently-assignable
    pieces (booking the room / designing the poster / buying materials for
    a workshop) — each genuinely separate effort deserving its own points.
    They are **not** for sequential checklist steps of one job done by one
    person (e.g. "open the warehouse / sort clothes / close the warehouse"
    as three subtasks of one shift) — chopping a single job into steps this
    way would let points be inflated by how finely it's split. Worth
    watching for once admins start using subtasks in practice; no code
    enforcement proposed for this distinction, just doc guidance for now.
    This is a deliberate trade-off, consistent with the product rationale
    (§1): points guide the evaluation rather than replace it, and the
    per-task ledger makes any inflation visible to the board, who can
    adjust subjectively.
- **Subtasks are independent tasks that happen to gate a parent.** The
  defining relationship is completion, not credit: "it's a subtask because
  the parent can't be finished without it," not "it's a subtask so its
  points belong to the parent." Concretely:
  - Each subtask carries its own worth (base + bonus) and pays it to
    **its own** finisher/assignees. The parent's assignees earn nothing
    from a child finishing (see 2.6).
  - **A parent cannot be marked finished while any subtask is still open**
    (i.e. not `finished` and not `canceled`). This is a hard rule,
    server-enforced (`finishTask` rejects with a dedicated error), not a
    UI courtesy — the volunteer responsible for the parent gets the
    positive feedback of a clean, completable checklist once every piece
    is done.
  - Worked example — organizing a workshop: the organizer holds the
    "organizează atelierul" task with a concrete deliverable, and branches
    "cumpără gustările pentru pauza de cafea" as a subtask — something they
    could have done themselves, but split off to allow collaboration. When
    a volunteer buys the snacks, **that volunteer** earns the snacks task's
    points; the organizer earns the organization task's points when its own
    deliverable is done and every subtask (including the snacks) is closed.
- Parent cards show subtask progress ("2/5"). Parent detail page lists
  subtasks.
- Subtasks appear in lists with a "↳ #parent" indicator.
- Cases that want *deeper* structure (a sub-project with its own audience,
  not just more steps of the same deliverable) are handled by **Projects**
  (2.7) instead of deeper task nesting — see the worked example there.

### 2.6 Points formula (deterministic)

```
worth   = base(urgency) + manualBonus          // shown before finishing
award   = worth + earlyBonus                   // granted at finish

base(urgency): low = 5, normal = 10, high = 20
manualBonus:   admin-set, ≥ 0, multiple of 5, default 0
earlyBonus:    kind = 'task' only: +5 if deadline set and finishedAt < deadline, else 0
               kind = 'event': always 0 (see 2.2)
```

- The free-form `points` input disappears from forms; the manual **bonus**
  field replaces it (so admins can still push a task's worth up, but the base
  stays deterministic).
- **Hierarchy is invisible to the formula.** Every task's worth is its own
  `base(urgency) + manualBonus`, whether it's a parent, a subtask, or a
  standalone task. Points never flow between parent and child: finishing a
  subtask pays the subtask's finisher, finishing a parent pays only the
  parent's worth to the parent's assignees. (Revision 2 had parents summing
  their children's bases — removed per the product owner's ruling; it also
  removes the `recomputeParentPoints` cascade entirely, since a task's worth
  can no longer change because a sibling/child changed.)
- Late completion has **no penalty** (positive reinforcement only).
- Legacy tasks keep their already-earned points; their stored `points` value
  stays as-is (no retroactive re-basing of *earned* history). New/edited tasks
  use the formula.
- **Recommended (needs confirmation, see open question 4):** at finish,
  `tasks.points` is overwritten with the final `award` (worth + earlyBonus),
  not left at `worth` — this matches "legacy tasks keep their already-earned
  points" meaning "the stored value is what was actually awarded." Not
  strictly required either way, since `deadline`/`finishedAt` persist and
  `earlyBonus` is always re-derivable, but it's cleaner for display code if
  `points` consistently means "final amount."

### 2.7 Projects (coordination layer)

New entity, not in the original draft. It came out of a concrete need: the
board wants to avoid "nobody knew this needed doing" gaps, and wants a way
to pool volunteer interest across a multi-task effort (e.g. *Campania de
Crăciun*) without that effort itself being a task.

- **A project is not a task.** It has no deliverable, no points, no
  deadline-in-the-task-sense, and no assignee in the accept/finish sense.
  What it has is a **follower list** and a **grouping scope**. Putting it
  in the `tasks` table would mean every task-shaped column (`points`,
  `assigneeId`, `startedAt`...) is dead weight on every project row, and
  every task service function has to special-case "is this actually a
  project?" — so it's its own table instead.
- Schema: `projects(id, title, description, createdBy, status(active|archived),
  createdAt)`; `project_followers(project_id, volunteer_id, createdAt)` (the
  interest pool); `tasks.projectId` nullable FK linking a task into a
  project's scope.
- **Nested projects are out of scope for now** (no `parentProjectId`).
  Worked example: *Campania de Crăciun* has children *Design social media*,
  *Contactează sponsori*, *Organizează evenimentul de închidere* — these are
  ordinary tasks (with subtasks, if the closing event itself needs
  breaking down per 2.5) scoped to the campaign project. If closing-event
  coordination turns out to attract a genuinely different audience than the
  campaign at large, it may deserve its own follower pool later — revisit
  once that's observed in practice rather than building for it now (open
  question 7).
- Board features enabled by a project: filter tasks and volunteers by
  project; preassign a follower directly onto a task within the project
  (bypassing the general candidate pool); a project dashboard listing every
  task's assignment/status at a glance — this is the actual answer to
  "nobody worked on this," more directly useful than trying to infer
  staffing gaps from a points-summing tree.
- Volunteer-facing feature: following a project surfaces notifications when
  tasks are created or assigned within it.
- **The distinction that matters:** subtasks (2.5) are for "how do we break
  this deliverable into pieces" — projects are for "who wants to know about
  this." A task can have subtasks and also belong to a project; those are
  independent relationships.

### 2.8 Additions (phased after core)

*(Hand-raise, originally listed here, is now core — see 2.3.)*

1. **Recurring tasks** — `recurrence` column (`none | weekly | monthly`). When
   a recurring task is finished, spawn the next occurrence (same title,
   description, urgency, bonus, group, recurrence, **kind, neededAssignees,
   requiresApproval, projectId**; fresh dates; no assignees, no notes
   copied). The additions in bold are new copy targets from this revision.
2. **Points ledger** — `points_events(id, volunteer_id, task_id, amount,
   reason, created_at)`. Written on every award starting in Phase 1 (see
   3.1); `/api/me/points` returns the total + recent events starting Phase
   1; UI (cont page history list) ships Phase 2.
3. **Tags** — free-text `tags` column (comma-separated) on tasks;
   `groups.defaultTags` (already in the schema) pre-fills tasks created in
   that group; tag filter chips on the list.
4. **Deadline reminders** — periodic check (the bot process already runs
   continuously): for `kind = 'task'`, 24h before `deadline`; for
   `kind = 'event'`, before `startDate` instead, with copy describing the
   event rather than a due date. `remindedAt` column prevents duplicates.
   This job is also what flips event-kind tasks to `working` at `startDate`
   (2.2).
5. **Project notifications & dashboard UI** — follower notifications on
   task creation/assignment within a project; the board-facing project
   dashboard (2.7). Schema ships in Phase 1; this UI/notification layer
   ships Phase 2 (see open question 2).

---

## 3. Implementation plan

### Phase 1 — Core model (this round)

This round is larger than the original draft implied — the accept/finish
flow needs a real redesign now that assignment is decoupled from the
`tasks.assigneeId` column, and the candidate-pool mechanism (previously
filed as Phase 3) is pulled forward because it's the load-bearing mechanism
for curated single-assignee tasks like the design-task example, not an
optional add-on.

**Migration 0006** (hand-written; SQLite table rebuilds where needed, as in
`0004`):

- `tasks`: add `urgency` (default `'normal'`), `start_date`, `parent_id`
  (self-FK), `kind` (default `'task'`), `needed_assignees` (nullable),
  `requires_approval` (default `false`), `project_id` (FK), `recurrence`
  (default `'none'`, used in Phase 3), `tags`, `reminded_at`; keep `points`
  as the stored *worth/award* (see 2.6).
- New tables: `task_assignees`, `task_deps`, `task_candidates`,
  `points_events`, `projects`, `project_followers`.
- Data migration: copy `assignee_id` rows into `task_assignees`; backfill
  `urgency = 'normal'`, `kind = 'task'`; leave existing `points` untouched.
- **Suggestion, not required:** consider leaving `tasks.assignee_id` in
  place (unused/deprecated) rather than dropping it in this migration.
  Dropping it likely forces the same full table-rebuild pattern `0004`
  used, which is the riskiest part of any SQLite migration; a follow-up
  cleanup migration can drop it later once `task_assignees` has been live
  for a while, at no real ongoing cost.

**Service layer** (`TaskService`):

- `createTask` / `updateTask`: accept urgency, startDate, kind, parentId
  (with the single-level cap check from 2.5), neededAssignees,
  requiresApproval, assignee list (admin-preassigned), bonus
  (multiple-of-5 validation), tags, projectId; compute and store
  `points = base + bonus` — no hierarchy term (2.6).
- Assignment actions — replaces the old single `acceptTask`:
  - `claimTask(id, volunteerId)`: unassigned/open-capacity task,
    `requiresApproval = false` → inserts into `task_assignees` directly.
    Rejects if `requiresApproval = true` (candidate route instead) or if
    capacity is already full (no waitlist, Phase 1).
  - `raiseHand(id, volunteerId)`: inserts into `task_candidates`. Used when
    `requiresApproval = true`.
  - `promoteCandidate(id, volunteerId, actorId)`: admin-only; moves a
    candidate into `task_assignees`, respecting `neededAssignees`.
  - Status transition: on the first confirmed assignee (via any of the
    above), `kind = 'task'` tasks flip to `working` immediately;
    `kind = 'event'` tasks stay as-is until the reminder job flips them at
    `startDate` (see open question 3 for the status-granularity caveat).
- `finishTask`: membership check against `task_assignees` (not
  `assigneeId`); any assignee may call it; award = worth + earlyBonus
  written to **every** assignee's `points_events` and `volunteers.points`
  inside one transaction. **Subtask gate:** if the task has subtasks, at
  least one of which is still open (not `finished`/`canceled`), the finish
  is rejected server-side (`subtasks_open`) — the UI surfaces which
  subtasks remain. Recurring spawn hook (Phase 3).
- `listTasks`: include urgency, kind, startDate, assignee names (multi —
  needs a `group_concat`-style aggregation or a second query per task,
  since the old single-FK join no longer holds), blocker ids/titles,
  subtask progress counts, tags, candidate-pool size, projectId.
- Dependency helpers: `addDependency`, `removeDependency` with cycle
  detection (`WITH RECURSIVE`).
- Project helpers: `createProject`, `followProject`, `unfollowProject`,
  `listProjectTasks`, `preassignFollower` (board preassigns a follower
  straight onto a task in the project, bypassing the candidate pool).

**API** (zod schemas updated): task create/edit payloads gain the new
fields; `/api/me/points` returns `{ points, events[] }`; new
`/api/projects` CRUD + follow endpoints.

**Mini App UI**:

- Create/edit form: urgency selector, kind toggle (task/event, changes
  date-field labels), start date / event-time picker, capacity + curation
  fields, admin preassignment picker, bonus field (step 5), tags,
  dependency picker, project picker; points display is computed/read-only.
- Cards: urgency chip, kind-appropriate date display, multiple assignee
  initials, capacity indicator ("2/3") or pool size ("4 interesați"),
  blocker badge (warning), subtask progress, tags, project tag/chip.
- Dashboard: urgency filter chip row; project filter; "available" sorted by
  start date/age.
- Task page: blockers list, subtasks section, candidate pool (for curated
  tasks, with promote action for admins), points breakdown line
  ("10 bază + 5 bonus + 5 devans = 20").
- Project page (basic, schema-driven): follow/unfollow button; list of
  tasks in the project with status at a glance. Full notification UX is
  Phase 2 (2.8.5) — this is the minimum needed so the schema isn't inert.

**Bot**:

- `/sarcina` and `/sarcina_<id>` render the new fields (urgency, kind, start,
  blockers, subtask progress, multiple responsabili, capacity/pool status).
- `/sarcina_noua` gains optional args (e.g. `/sarcina_noua !urgent «titlu»`
  for urgency, `!eveniment` for kind; exact syntax decided during
  implementation).
- `/accept_sarcina` routes to claim or raise-hand depending on
  `requiresApproval`; finish flow announces points to each assignee.

**Tests**: service tests for the formula (each urgency, bonus, early bonus
gated by kind — identical for parents and subtasks, no hierarchy term),
multi-assignee accept/finish/award, capacity/curation flows (claim,
raise-hand, promote, full-capacity rejection), dependency cycle rejection,
subtask depth-cap rejection, subtask progress, **parent finish blocked while
subtasks open / allowed once all are finished-or-canceled / points staying
with each task's own finisher**, project follow/preassign, migration 0006
against a seeded v1 DB.

### Phase 2 — Transparency & hygiene

- Points ledger UI (cont page: history list).
- Tags: filter chips + `groups.defaultTags` prefill.
- Deadline reminders in groups, kind-aware anchoring (24h before deadline
  for tasks, before startDate for events); same job flips event status at
  startDate.
- Project follower notifications (bot DM + in-app) and the fuller project
  dashboard (filtering, at-a-glance staffing view for the board).

### Phase 3 — Growth

- Recurring task spawning on finish, copying the full field set including
  kind/capacity/curation/project.
- Nested projects — only if 2.7's deferred case (a sub-effort needing its
  own independent follower pool) turns out to need it in practice.
- **Reliability stats (candidate, not committed):** once the ledger has real
  history, derive per-volunteer signals for the board's evaluation —
  on-time completion rate (earlyBonus hit-rate), share of high-urgency work
  taken, subtasks delivered vs. parent load. Read-only aggregates over
  `points_events` + tasks; no new write paths. Aligns with the product
  rationale in §1: points guide, structure makes reliability visible.

### Out of scope (explicitly)

- Negative points / penalties for lateness.
- Hard enforcement of blocker *dependencies* (`task_deps`) or start dates —
  both stay soft warnings. The single hard gate is parent completion vs.
  open subtasks (2.5).
- Multi-level subtask nesting — now enforced in the data model, not just
  the UI (see 2.5). Deeper coordination needs go through Projects instead.
- Waitlisting on a capacity-limited, non-curated task once it's full —
  claims are simply rejected in Phase 1.
- Role-differentiated capacity within one task (e.g. "1 organizer + 3
  participants" on the same task) — use separate task rows instead (e.g.
  "Organizator atelier X" / "Participant atelier X"); avoids a second
  dimension on the capacity model.
- Nested projects (`parentProjectId`) — deferred, see Phase 3.

---

## 4. Open questions

1. Should `requiresApproval` be set per task each time, or default at the
   group level (like `defaultTags` already does) with a per-task override?
   PR-type groups probably always want curation; warehouse-type groups
   never do — a group default could save a lot of repeated clicking.
2. Should Projects ship with its notification/dashboard UI in Phase 1, or
   schema-and-basics in Phase 1 with the fuller UI in Phase 2 (as currently
   drafted above)? Leaning toward the latter to keep Phase 1's scope from
   growing further, but worth confirming given it's the board's most
   directly-requested feature from this round.
3. Is `idle`/`working` granular enough once assignment is decoupled from
   "started," or does an event-kind task with confirmed assignees but a
   future `startDate` need a distinct status (e.g. "scheduled") rather than
   relying on assignee-count + date comparisons in the UI?
4. At finish, should `tasks.points` be overwritten with the final `award`
   (worth + earlyBonus), or stay at `worth` with the early bonus only
   surfaced via `points_events`/derived display? Recommended: overwrite
   (see 2.6), but not yet confirmed.
5. Tags: completely free-form, or normalized to a fixed set per group
   later? Leaning free-form now, normalize only if sprawl actually shows up.
6. Nested projects: revisit if a sub-effort (like a campaign's closing
   event) turns out to need a genuinely separate follower pool from its
   parent project, rather than building for it speculatively now.

*(Resolved during review, no longer open: claiming stays open to any
volunteer rather than becoming admin-only — it composes with the candidate
pool for curated tasks. Recurring tasks spawn unassigned, not carrying
assignees forward.)*
