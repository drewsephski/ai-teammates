# Plan 032 — Fetch recent history independently for each routine

> Read the full plan, run the drift check, then work through the gates in order. Record results here and update only row 032 in `plans/README.md` unless the reviewer maintains the index.

## Status

- DONE · Finding #13 · P2 · Correctness · query performance
- Effort S (hours) · Change risk LOW · Confidence HIGH
- Dependencies — None
- Planned at commit `60b0698`, 2026-12-21 (America/Chicago)

## Drift check and Git workflow

Run first from the root of `ai-teammates`. Compare committed, staged, unstaged and new paths to the excerpts below. Expected changes from earlier work are acceptable only when the required behavior still holds. Preserve other sessions’ edits and existing index entries.

```sh
git status --short --branch
git diff --stat 60b0698..HEAD -- lib/routines.ts tests/routine-runs.test.ts plans/032-bound-history-per-routine.md plans/README.md
git diff HEAD -- lib/routines.ts tests/routine-runs.test.ts
```

Stay on the current branch. Leave changes uncommitted. No branches, worktrees, stash, pushes, issues, releases, live checks, production database access or shared server restarts. Keep credentials and environment contents out of output.

## Why this matters

An account-wide limit is applied before grouping results. With 500 newer runs on a busy routine, the list returned zero recent runs for a quieter routine whose detail query returned two. The Activity control is hidden when this list is empty.

## Current state

**`lib/routines.ts:546–554`** The global cutoff runs before perRoutine. The detail path at 558–571 clamps the requested count to 1–50.

```ts
    .orderBy(desc(routineRuns.scheduledAt))
    .limit(options.routineId ? perRoutine : 500)
  const byRoutine = new Map<string, PublicRoutineRun[]>()
  for (const { routineId, ...run } of rows) {
    const list = byRoutine.get(routineId) ?? []
    if (list.length < perRoutine) list.push(run)
    byRoutine.set(routineId, list)
  }
  return byRoutine
```

**`services/routines.ts:8–16`** Even a bot-filtered list requests account-wide history. Preserve the existing map shape.

```ts
export async function listRoutines(userId: string, botId?: string) {
  const [list, runs] = await Promise.all([
    routines.listRoutines(userId, botId),
    routines.recentRoutineRuns(userId),
  ])
  return list.map((routine) => ({
    ...routine,
    recentRuns: runs.get(routine.id) ?? [],
  }))
```

**`components/activity/routine-list.tsx:282–286`** Empty history hides the control.

```tsx
      {runs.length > 0 && (
        <div className="flex flex-col gap-2">
          <Button
            type="button"
            variant="ghost"
```

**`db/schema.ts:800–803`** The existing index supports a bounded per-routine lookup.

```ts
  (table) => [
    index("routine_runs_routine_idx").on(table.routineId, table.scheduledAt),
    index("routine_runs_user_idx").on(table.userId, table.scheduledAt),
  ]
```

**`tests/routine-runs.test.ts:817–826`** Use fixed times and independent routine IDs.

```ts
test("each run keeps its own history row: start, outcome and what its turns spent", async () => {
  const created = await lib.createRoutine(
    OWNER,
    input("bot_owner2", "history_1", { kind: "interval", hours: 6 })
  )
  await park(created.id)
  const routine = await row(created.id)
  const first = new Date("2026-10-26T13:00:00Z")
  const second = new Date("2026-10-26T19:00:00Z")
  const { deps } = fakeDeps()
```

## Scope

Edit only the following paths, plus this plan’s execution record and its index row.

- `lib/routines.ts`
- `tests/routine-runs.test.ts`

**Out of scope** — No new schema or indexes, API changes, unbounded history transfer, N+1 requests, changed retention or new Activity UI.

## Conventions and tools

Use the existing pnpm 10 workspace and strict TypeScript. Target Node 24. Use installed dependencies without reinstalling. Read `node_modules/next/dist/docs/01-app/01-getting-started/02-project-structure.md` before coding. Review `docs/autonomy.md` for the affected lifecycle.

Use `node:test` and `node:assert/strict` with the existing tsx runner. No environment file, real messages, external providers or spent credits. In database tests start `startTestDatabase()` in before(), then dynamically import the database and services. Stop it in after(). Scope every query by the authenticated owner.

## Commands and expected results

| Purpose | Command | Success |
|---|---|---|
| Toolchain | `pnpm --version && node --version` | Both available |
| Focused | `pnpm exec tsx --test tests/routine-runs.test.ts tests/routine-events.test.ts tests/autonomy-tenancy.test.ts` | Exit 0 after the fix |
| Lint | `pnpm exec eslint lib/routines.ts tests/routine-runs.test.ts` | Exit 0 |
| Format | `pnpm exec prettier --check lib/routines.ts tests/routine-runs.test.ts` | All edited TypeScript passes |
| Type check | `pnpm typecheck --incremental false` | Exit 0 |
| Offline suite | `pnpm test` | Zero failures |
| CI build | `pnpm build` | Next.js and custom server bundle both succeed on Node 24 |

Limit formatting to files this plan actually changes. CI builds use placeholder configuration. Report the build separately if it was not run locally. An expected failing regression below is a baseline observation, never a passing final gate.

## Steps

### 1. Create a skewed history fixture

- In `tests/routine-runs.test.ts` create two routines for one owner, on different bots.
- Insert six older rows for one and at least 500 newer rows for the other with unique IDs, deterministic times, varied statuses, detail and spent. Include two tied timestamps and a different owner.
- Compare recentRoutineRuns and the service’s bot-filtered list to listRoutineRuns. Add a routine with no history.

**Verify** — `pnpm exec tsx --test tests/routine-runs.test.ts`

The quieter routine’s list is empty even though its detail query has results.

### 2. Apply the bound inside each routine lookup

- Update recentRoutineRuns in `lib/routines.ts`.
- For the account view prefer one SQL statement selecting owner-scoped routines with an inner lateral subquery selecting that owner’s matching routineRuns ordered by scheduledAt DESC, id DESC, limited to perRoutine.
- Use Drizzle aliases and column references, explicit projection and deterministic outer ordering. Keep the single-routine query owner-scoped with the same order.
- Return the existing Map without duplicating the grouping policy. Retain Date decoding, optional perRoutine, public fields and owner check in listRoutineRuns. Use no per-routine application loop of queries.

**Verify** — `pnpm exec tsx --test tests/routine-runs.test.ts`

Each populated routine gets its own newest five by default, including older rows beyond the former cutoff. Ties resolve consistently with detail.

### 3. Prove bounds and isolation

- Add perRoutine=1, empty account, tied times, single-routine limit 50, and a bot-filtered service read. Assert no internal spentKeys or userId in the returned runs.
- With a test-local query observer or injected query counter confirm that the account history lookup issues one statement for both two and many routines. Do not count test fixture writes.

**Verify** — `pnpm exec tsx --test tests/routine-runs.test.ts tests/routine-events.test.ts tests/autonomy-tenancy.test.ts`

Stable counts and order, no cross-account rows and constant query count. All suites pass.

## Test plan

- Assert the fixture compares IDs, statuses, details, dates and spend. Check the empty service row has recentRuns=[] and no synthetic run.
- Use the existing PGlite schema and fixtures. Keep tests independent of wall-clock intervals or other tests’ shared owner counts.

## Done criteria

- [x] `pnpm exec tsx --test tests/routine-runs.test.ts tests/routine-events.test.ts tests/autonomy-tenancy.test.ts` exits 0 with the new assertions active.
- [x] Scoped ESLint and Prettier checks above exit 0.
- [x] `pnpm typecheck --incremental false` and `pnpm test` exit 0. Record totals and any separate CI build result.
- [x] `git diff --check -- lib/routines.ts tests/routine-runs.test.ts` exits 0. Compare `git status --short` with the initial inventory to verify all new edits are in scope.
- [x] Record verification below, then mark row 032 DONE in `plans/README.md`. Keep release status separate.

## STOP conditions

Stop if the installed Drizzle version cannot preserve typed results for the lateral join. A partitioned SQL window with a database-side rank bound is acceptable if verified with the same tests. Do not raise the global limit.

Stop and report conflicting drift, a failed gate that persists after a reasonable correction, or a required edit beyond scope. Record the failing command and the smallest unresolved decision. Never discard another session’s work.

## Maintenance and release

Keep newest-first ordering and identical tie-breaks across list and detail. A per-account page limit does not guarantee fairness between schedules.

Railway and Trigger.dev for shared lib/routines.ts. No schema push.

## Execution record

Verified locally on main at `60b0698` plus the uncommitted queue. 74 focused tests and 1483 full-suite tests passed. Scoped ESLint, Prettier, non-incremental type checking and diff checks passed. The combined local Node 24 production build passed with CI placeholders. Hosted CI and release checks remain pending. The same lateral query serves both account and single-routine history with an optional outer ID filter. Two and 17 routines each used one statement.
