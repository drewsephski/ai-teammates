# Plan 025 — Start each timed routine with its own status

> Read the full plan, run the drift check, then work through the gates in order. Record results here and update only row 025 in `plans/README.md` unless the reviewer maintains the index.

## Status

- DONE · Finding #6 · P1 · Correctness · scheduling
- Effort S (hours) · Change risk MED · Confidence HIGH
- Dependencies — None
- Planned at commit `60b0698`, 2026-12-21 (America/Chicago)

## Drift check and Git workflow

Run first from the root of `ai-teammates`. Compare committed, staged, unstaged and new paths to the excerpts below. Expected changes from earlier work are acceptable only when the required behavior still holds. Preserve other sessions’ edits and existing index entries.

```sh
git status --short --branch
git diff --stat 60b0698..HEAD -- lib/routines.ts tests/routine-runs.test.ts docs/autonomy.md plans/025-reset-timed-run-status.md plans/README.md
git diff HEAD -- lib/routines.ts tests/routine-runs.test.ts docs/autonomy.md
```

Stay on the current branch. Leave changes uncommitted. No branches, worktrees, stash, pushes, issues, releases, live checks, production database access or shared server restarts. Keep credentials and environment contents out of output.

## Why this matters

A second scheduled run inherits the previous completed or blocked status because the claim advances the timestamp before the start guard reads it. An offline two-claim test with a failed second post produced a completed summary and failed history. The stopped-run sweep also misses a run whose summary never became started.

## Current state

**`lib/routines.ts:855–864`** dispatchDueRoutines advances identity. Only missed work assigns a new status.

```ts
        .set({
          nextRunAt: plan.next,
          enabled: plan.next !== null,
          lastRunAt: dueAt,
          lastRunId: routineRunMessageId(row.id, dueAt),
          ...(plan.action === "missed" && {
            lastStatus: "skipped" as const,
            lastError: MISSED_RUN_ERROR,
          }),
        })
```

**`lib/routines.ts:658–663`** The retry guard mistakes the inherited terminal state for the new run’s result.

```ts
          or(
            isNull(routines.lastRunAt),
            ne(routines.lastRunAt, scheduledAt),
            isNull(routines.lastStatus),
            notInArray(routines.lastStatus, ["completed", "blocked"])
          )
```

**`lib/routines.ts:695–702`** Post failure updates only a matching started summary. The sweep selects started at 959.

```ts
      .update(routines)
      .set({ lastStatus: "failed", lastError: "Couldn't start the run." })
      .where(
        and(
          eq(routines.id, routine.id),
          latestRunIdentity(messageId, scheduledAt),
          eq(routines.lastStatus, "started")
        )
```

**`lib/routines.ts:1162–1174`** The event reservation is the local model for recording identity, status and error together. Preserve its distinct retry cleanup.

```ts
    await tx
      .update(routineEvents)
      .set({ runId })
      .where(eq(routineEvents.id, event.webhookId))
    await tx
      .update(routines)
      .set({
        lastRunId: runId,
        lastRunAt: now,
        lastStatus: "started",
        lastError: null,
      })
      .where(eq(routines.id, routine.id))
```

**`tests/routine-runs.test.ts:244–255`** Extend the first-claim fixture through a second real cron claim.

```ts
  const started = await row(id)
  assert.equal(started.lastStatus, "started")
  assert.equal(started.lastRunAt?.getTime(), due.getTime())
  // Counted from when it was due, so the cadence doesn't drift
  assert.equal(started.nextRunAt?.getTime(), due.getTime() + 4 * 3_600_000)

  const done = await lib.recordRoutineRunOutcome(OWNER, messageId, {
    status: "completed",
  })
  assert.deepEqual(done, { updated: true })
  const finished = await row(id)
  assert.equal(finished.lastStatus, "completed")
```

## Scope

Edit only the following paths, plus this plan’s execution record and its index row.

- `lib/routines.ts`
- `tests/routine-runs.test.ts`
- `docs/autonomy.md`

**Out of scope** — No new cron, schema, notification policy, cadence rules, retrying an ambiguous append, or changes to how a stopped run finds related reports.

## Conventions and tools

Use the existing pnpm 10 workspace and strict TypeScript. Target Node 24. Use installed dependencies without reinstalling. Read `node_modules/next/dist/docs/01-app/01-getting-started/02-project-structure.md` before coding. Review `docs/autonomy.md` for the affected lifecycle.

Use `node:test` and `node:assert/strict` with the existing tsx runner. No environment file, real messages, external providers or spent credits. In database tests start `startTestDatabase()` in before(), then dynamically import the database and services. Stop it in after(). Scope every query by the authenticated owner.

## Commands and expected results

| Purpose | Command | Success |
|---|---|---|
| Toolchain | `pnpm --version && node --version` | Both available |
| Focused | `pnpm exec tsx --test tests/routine-runs.test.ts tests/routine-events.test.ts tests/routine-policy.test.ts` | Exit 0 after the fix |
| Lint | `pnpm exec eslint lib/routines.ts tests/routine-runs.test.ts` | Exit 0 |
| Format | `pnpm exec prettier --check lib/routines.ts tests/routine-runs.test.ts` | All edited TypeScript passes |
| Type check | `pnpm typecheck --incremental false` | Exit 0 |
| Offline suite | `pnpm test` | Zero failures |
| CI build | `pnpm build` | Next.js and custom server bundle both succeed on Node 24 |

Limit formatting to files this plan actually changes. CI builds use placeholder configuration. Report the build separately if it was not run locally. An expected failing regression below is a baseline observation, never a passing final gate.

## Steps

### 1. Reproduce with two cron claims

- In `tests/routine-runs.test.ts` use dueRoutine, fakeDeps and dispatchDueRoutines with limit one and isolated schedules. Finish the first run via recordRoutineRunOutcome.
- Use its actual nextRunAt for the second dispatch. Inside post assert the second summary is started with no prior error and matching identity. Repeat after blocked and with a throwing second post.
- Avoid advancing unrelated fixtures by parking them or using a dedicated time window.

**Verify** — `pnpm exec tsx --test tests/routine-runs.test.ts`

The second summary retains the old completed or blocked result on the baseline. A failed second post disagrees with history.

### 2. Initialize a new reservation atomically

- In `lib/routines.ts` first distinguish an identical already-settled run ID from a new occurrence. Advance cadence without resetting the status or reposting an already-settled occurrence.
- For a new occurrence write started and null lastError in the same locked claim update as the new timed ID and due time. Preserve the missed branch as skipped with MISSED_RUN_ERROR.
- Pass the exact reserved ID to runRoutine so its existing reserved-run behavior keeps subsequent updates conditional on that identity.
- Ensure the new timed reservation has a started history row before dispatch, using the existing saveRun semantics or a transaction-aware helper. Never reset terminal history on identical ID replay.
- Preserve the current direct Run now and event paths.

**Verify** — `pnpm exec tsx --test tests/routine-runs.test.ts tests/routine-events.test.ts`

Second claims start clean, skips and failed posts agree with history, and the tests for early outcomes and duplicate dispatch still pass.

### 3. Close pre-post failures safely

- For exceptions in deps.check or before post, conditionally transition the reserved timed summary and history from started to failed for that ID.
- Separate pre-post errors from ambiguous post or later activity failures. Never overwrite a newer run or a terminal report.
- Exercise closeStoppedRoutineRuns after a successful second post with no outcome, and an earlier run reporting late. Clarify the claim interval in `docs/autonomy.md`.

**Verify** — `pnpm exec tsx --test tests/routine-runs.test.ts tests/routine-policy.test.ts`

One failure for an abandoned claim, no false completion, no duplicate work and no schedule drift.

## Test plan

- Use real PGlite reads of both rows and activity keys. Cover completed → started, blocked → started, second failure, missed deadline, allowance skip, late report and same-ID retry.
- Keep the current event cleanup, manual run deduplication and one-off disable assertions. Check a newer manual run cannot be clobbered by a delayed reserved start.

## Done criteria

- [x] `pnpm exec tsx --test tests/routine-runs.test.ts tests/routine-events.test.ts tests/routine-policy.test.ts` exits 0 with the new assertions active.
- [x] Scoped ESLint and Prettier checks above exit 0.
- [x] `pnpm typecheck --incremental false` and `pnpm test` exit 0. Record totals and any separate CI build result.
- [x] `git diff --check -- lib/routines.ts tests/routine-runs.test.ts docs/autonomy.md` exits 0. Compare `git status --short` with the initial inventory to verify all new edits are in scope.
- [x] Record verification below, then mark row 025 DONE in `plans/README.md`. Keep release status separate.

## STOP conditions

Stop if passing the reserved ID changes event retry ownership, a manual and timed run share an already settled ID that would be reopened, or a transaction must remain open during a remote post.

Stop and report conflicting drift, a failed gate that persists after a reasonable correction, or a required edit beyond scope. Record the failing command and the smallest unresolved decision. Never discard another session’s work.

## Maintenance and release

Check the status and message ID as one unit at every claim site. Distinguish a new occurrence from retrying the same occurrence.

Railway and Trigger.dev because both use lib/routines.ts.

## Execution record

Verified locally on main at `60b0698` plus the uncommitted queue. 64 focused tests and 1464 full-suite tests passed. Scoped ESLint, Prettier, non-incremental type checking and diff checks passed. The combined local Node 24 production build passed with CI placeholders. Hosted CI and release checks remain pending. An intermittent PGlite connection/protocol failure affected gifts.test.ts. Its 24 tests and the entire suite passed on rerun with no code changes.
