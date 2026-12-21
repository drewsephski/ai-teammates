# Plan 029 — Use the exact routine run when recovering a stopped task

> Read the full plan, run the drift check, then work through the gates in order. Record results here and update only row 029 in `plans/README.md` unless the reviewer maintains the index.

## Status

- DONE · Finding #10 · P1 · Correctness · recovery
- Effort M (about one day) · Change risk MED · Confidence HIGH
- Dependencies — [025](025-reset-timed-run-status.md), [028](028-report-interrupted-work.md)
- Planned at commit `60b0698`, 2026-12-21 (America/Chicago)

## Drift check and Git workflow

Run first from the root of `ai-teammates`. Compare committed, staged, unstaged and new paths to the excerpts below. Expected changes from earlier work are acceptable only when the required behavior still holds. Verify the required earlier work is present and tested before starting. Preserve other sessions’ edits and existing index entries.

```sh
git status --short --branch
git diff --stat 60b0698..HEAD -- db/schema.ts lib/notify.ts lib/turn-outcome.ts lib/routines.ts trigger/chat.ts tests/turn-outcome.test.ts tests/routine-runs.test.ts tests/routine-events.test.ts docs/autonomy.md plans/029-match-recovery-to-routine-run.md plans/README.md
git diff HEAD -- db/schema.ts lib/notify.ts lib/turn-outcome.ts lib/routines.ts trigger/chat.ts tests/turn-outcome.test.ts tests/routine-runs.test.ts tests/routine-events.test.ts docs/autonomy.md
```

Stay on the current branch. Leave changes uncommitted. No branches, worktrees, stash, pushes, issues, releases, live checks, production database access or shared server restarts. Keep credentials and environment contents out of output.

## Why this matters

A timed run can be credited with another task’s completion because the sweeper matches chat, owner and time. In PGlite an unrelated work_finished event settled a stopped run as completed. Store the originating run ID separately from notification deduplication. Preserve the current conservative recovery for event-triggered runs.

## Current state

**`lib/routines.ts:1015–1028`** The first matching turn in the same chat wins. latestRunIdentity at 574–580 protects only the target of the write.

```ts
          and(
            eq(activityEvents.userId, routine.userId),
            eq(activityEvents.chatId, routine.chatId),
            inArray(activityEvents.kind, [
              "work_finished",
              "work_failed",
              "question_asked",
            ]),
            like(activityEvents.dedupeKey, "turn:%"),
            gte(activityEvents.createdAt, startedAt)
          )
        )
        .orderBy(asc(activityEvents.createdAt))
        .limit(1)
```

**`trigger/chat.ts:1779–1780`** This notification key identifies a worker turn. The routine’s root is available via turnModelUsage.originMessageId at 1209–1214.

```ts
  const path = `/chats/${turn.chatId}`
  const dedupeKey = `turn:${turn.runId}:${turn.turn}`
```

**`lib/routine-policy.ts:458–463`** Use the canonical identity parser for continuations and event runs.

```ts
  const runId = rootMessageId(messageId)
  if (!runId) return
  const event = /^routine_event_(.+)_([a-f0-9]{32})$/.exec(runId)
  if (event) return { runId, routineId: event[1] }
  const scheduled = parseRoutineRunMessageId(runId)
  if (scheduled) return { runId, ...scheduled }
```

**`lib/notify.ts:69–78`** Keep insert deduplication and the existing push gate.

```ts
  const [row] = await db
    .insert(activityEvents)
    .values({
      ...event,
      detail: event.detail?.slice(0, 500),
    })
    .onConflictDoNothing({ target: activityEvents.dedupeKey })
    .returning({ id: activityEvents.id })
  // A retried task already sent this one
  if (row && push) await sendPush(event.userId, push)
```

**`db/schema.ts:915–924`** Add an internal nullable field alongside the unique dedupe key. services/activity.ts lines 23–29 selects public fields explicitly.

```ts
    kind: activityKind().notNull(),
    title: text().notNull(),
    detail: text(),
    // Names the event, so a retried task records it once
    dedupeKey: text().unique(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("activity_events_user_created_idx").on(table.userId, table.createdAt),
  ]
```

**`tests/routine-runs.test.ts:754–761`** Turn this generic positive case into an explicit match and add a negative control.

```ts
  // reportUnattendedTurn wrote (and pushed) this; recordRoutineRunOutcome failed
  await db.insert(schema.activityEvents).values({
    userId: STUCK,
    kind: "question_asked",
    title: "Relay has a question",
    chatId: "chat_stuck",
    dedupeKey: "turn:run_reported:0",
  })
```

## Scope

Edit only the following paths, plus this plan’s execution record and its index row.

- `db/schema.ts`
- `lib/notify.ts`
- `lib/turn-outcome.ts` (extend the existing decision from plan 028)
- `lib/routines.ts`
- `trigger/chat.ts`
- `tests/turn-outcome.test.ts` (extend the existing tests from plan 028)
- `tests/routine-runs.test.ts`
- `tests/routine-events.test.ts`
- `docs/autonomy.md`

**Out of scope** — No migrations, backfills, changes to legacy dedupe keys, client data trust, API additions, full transcript reads or live schema commands. The new column is internal to the existing account-deleted table.

## Conventions and tools

Use the existing pnpm 10 workspace and strict TypeScript. Target Node 24. Use installed dependencies without reinstalling. Read `node_modules/next/dist/docs/01-app/01-getting-started/02-project-structure.md` before coding. Review `docs/autonomy.md` for the affected lifecycle. Load the `trigger-authoring-chat-agent` skill before editing `trigger/chat.ts`. Keep worker code free of Next.js runtime imports. Retain the managed stream, session binding, stored message shapes and endRun behavior.

Use `node:test` and `node:assert/strict` with the existing tsx runner. No environment file, real messages, external providers or spent credits. In database tests start `startTestDatabase()` in before(), then dynamically import the database and services. Stop it in after(). Scope every query by the authenticated owner.

## Commands and expected results

| Purpose | Command | Success |
|---|---|---|
| Toolchain | `pnpm --version && node --version` | Both available |
| Focused | `pnpm exec tsx --test tests/routine-runs.test.ts tests/routine-events.test.ts tests/routine-policy.test.ts tests/turn-outcome.test.ts tests/autonomy-tenancy.test.ts` | Exit 0 after the fix |
| Lint | `pnpm exec eslint db/schema.ts lib/notify.ts lib/turn-outcome.ts lib/routines.ts trigger/chat.ts tests/turn-outcome.test.ts tests/routine-runs.test.ts tests/routine-events.test.ts` | Exit 0 |
| Format | `pnpm exec prettier --check db/schema.ts lib/notify.ts lib/turn-outcome.ts lib/routines.ts trigger/chat.ts tests/turn-outcome.test.ts tests/routine-runs.test.ts tests/routine-events.test.ts` | All edited TypeScript passes |
| Type check | `pnpm typecheck --incremental false` | Exit 0 |
| Offline suite | `pnpm test` | Zero failures |
| CI build | `pnpm build` | Next.js and custom server bundle both succeed on Node 24 |

Limit formatting to files this plan actually changes. CI builds use placeholder configuration. Report the build separately if it was not run locally. An expected failing regression below is a baseline observation, never a passing final gate.

## Steps

### 1. Lock in the false-positive case

- In `tests/routine-runs.test.ts` start a timed routine with fakeDeps, park its next occurrence and add an unrelated same-user, same-chat work_finished after the start.
- Run closeStoppedRoutineRuns past grace with chatRunLive false. Require stopped=1, settled=0 and failed summary and history. Add a second routine and a manual long turn in the same chat.

**Verify** — `pnpm exec tsx --test tests/routine-runs.test.ts`

The old query incorrectly returns settled=1 for unrelated activity.

### 2. Record the canonical link

- Add nullable text routineRunId to activityEvents in `db/schema.ts` with an index for owner, run and createdAt. Add the optional field to recordActivity’s input in `lib/notify.ts`.
- In `trigger/chat.ts` derive it only from the already resolved routine origin used for outcome reporting.
- Attach it to all relevant final turn events in reportUnattendedTurn, including questions, approvals resumed from their actual origin and continued work. Leave unrelated events null.
- Keep dedupeKey and push payload unchanged. Update the matching positive fixture to use recordActivity with the exact ID.
- Extend the `lib/turn-outcome.ts` reporting projection from the interruption work, with tests in `tests/turn-outcome.test.ts`.
- Test propagation through the production mapping, without exposing the ID in the activity response.

**Verify** — `pnpm exec tsx --test tests/autonomy-tenancy.test.ts tests/routine-events.test.ts tests/turn-outcome.test.ts`

Both suites pass with the in-memory schema. A duplicate key still causes only one insert and notification.

### 3. Constrain settlement and preserve later outcomes

- In `lib/routines.ts` retain timed-only recovery. Select by exact activityEvents.routineRunId, owner, chat and permitted final report kinds. Keep time only as a sanity bound.
- Prefer the latest applicable exact report with deterministic tie ordering. Preserve a terminal run row if its summary write alone was lost and respect still-pending approvals before inferring completion.
- Require the existing stillStarted predicate on the summary and only update matching started history. Without evidence, use the stopped path. Remove the broad turn-prefix fallback.
- Document unlinked history and the timed-only rule in `docs/autonomy.md`.

**Verify** — `pnpm exec tsx --test tests/routine-runs.test.ts tests/routine-events.test.ts tests/routine-policy.test.ts`

Exact reports recover once, unrelated reports never settle, event recovery stays conservative and a late report cannot overwrite a newer run.

## Test plan

- Test same-chat different runs, another owner, a different chat, null linkage, a resumed approval, a continuation and duplicate events. Check failed, completed and blocked outcomes and push counts.
- Keep a case with a terminal history row but a stale summary. Verify no double notice. Test activity API field selection and the unmodified event-run rules.

## Done criteria

- [x] `pnpm exec tsx --test tests/routine-runs.test.ts tests/routine-events.test.ts tests/routine-policy.test.ts tests/turn-outcome.test.ts tests/autonomy-tenancy.test.ts` exits 0 with the new assertions active.
- [x] Scoped ESLint and Prettier checks above exit 0.
- [x] `pnpm typecheck --incremental false` and `pnpm test` exit 0. Record totals and any separate CI build result.
- [x] `git diff --check -- db/schema.ts lib/notify.ts lib/turn-outcome.ts lib/routines.ts trigger/chat.ts tests/turn-outcome.test.ts tests/routine-runs.test.ts tests/routine-events.test.ts docs/autonomy.md` exits 0. Compare `git status --short` with the initial inventory to verify all new edits are in scope.
- [x] Record verification below, then mark row 029 DONE in `plans/README.md`. Keep release status separate.

## STOP conditions

Stop if the origin cannot be established from the existing validated workflow, if an unlinked event is required for success, or if a schema preview includes unrelated destructive changes. Never fall back to matching by chat alone.

Stop and report conflicting drift, a failed gate that persists after a reasonable correction, or a required edit beyond scope. Record the failing command and the smallest unresolved decision. Never discard another session’s work.

## Maintenance and release

Two phases are needed for release. The additive schema must exist before either runtime selects or writes it. Older unlinked reports provide no proof of success. Keep the existing idempotent push identity independent of the routine link.

Requires separately authorized schema work with pnpm db:push before Railway and Trigger.dev. Review only the additive column and index. This plan authorizes no database push.

## Execution record

Verified locally on main at `60b0698` plus the uncommitted queue. 91 focused tests and 1475 full-suite tests passed. Scoped ESLint, Prettier, non-incremental type checking and diff checks passed. The combined local Node 24 production build passed with CI placeholders. Hosted CI and release checks remain pending. After PGlite verification, the authorized production `pnpm db:push` applied only the new column and index. The application connection confirmed the column type, nullability, index readiness, validity and key order. A second scoped preview was clean.
