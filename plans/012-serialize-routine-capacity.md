# Plan 012 — Serialize routine creation at the account limit

> Read the whole plan before editing. Run each check in order from the root of ai-teammates. Stop and report any unexpected result. Update only your row in the current section of plans/README.md and the execution record here.

## Status

- DONE · Finding #3 · P1 · correctness
- Effort M (about a day) · Risk MED · Confidence HIGH
- Depends on no other plan.
- Planned at commit `0c938e4`, 2026-12-20 (America/Chicago)

## Drift check and Git workflow

Run these first. Compare the excerpts with the current files including uncommitted work. Expect no unexplained changes in scope. Earlier planned edits outside these excerpts and other index rows are fine. Preserve everyone's work. Stop on conflicting edits or changed assumptions.

```sh
git status --short --branch
git diff --stat 0c938e4..HEAD -- lib/routines.ts tests/routine-runs.test.ts tests/routine-events.test.ts tests/gifts.test.ts plans/012-serialize-routine-capacity.md plans/README.md
git diff HEAD -- lib/routines.ts tests/routine-runs.test.ts tests/routine-events.test.ts tests/gifts.test.ts
```

Stay on the current branch. Leave changes uncommitted. No branching, worktrees, stashing, pushes, releases or external issues. Never print credentials, read environment files into output, change a shared service or use a production database.

## Why this matters

With two routines on a Free account, two distinct concurrent requests both passed the count check and committed four rows in PGlite. Free allows three and paid allows fifty, including paused routines. Ordinary forms, tools and quick setup share createRoutine. Gift claims insert independently and must participate in the same serialization.

## Current state and conventions

**`lib/routines.ts:197-203,211-218,237-240`** The retry lookup and capacity read precede a separate insert.

```ts
  const values = routineInsertSchema.parse(input)
  const id = teamOperationId(userId, "routine", values.requestId)
  const [existing] = await db
    .select()
    .from(routines)
    .where(and(eq(routines.id, id), eq(routines.userId, userId)))
  if (existing) return publicRoutine(existing)
// …
  const plan = await getAccountPlan(userId)
  const [{ total }] = await db
    .select({ total: count() })
    .from(routines)
    .where(eq(routines.userId, userId))
  assertRoutineCapacity(plan.tier, total)

  const chatId = await routineChat(userId, bot.id, id, options.chatId)
// …
    .onConflictDoNothing()
    .returning()
  if (row && event) return publicRoutine(await watchEvent(row, event, options))
  return publicRoutine(row ?? (await ownedRoutine(userId, id)))
```

**`services/gifts.ts:318-323,368-375`** Reuse this exact transaction lock and count all rows.

```ts
  const outcome = await db.transaction(async (tx) => {
    // Same key as provisionTeammate's session lock. Serialize cards and
    // ordinary bot creation per account, then lock the card across accounts.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`team:${userId}`}, 0))`
    )
// …
    const routineCount = upcoming.filter(Boolean).length
    if (routineCount) {
      const [size] = await tx
        .select({ value: count() })
        .from(routines)
        .where(eq(routines.userId, userId))
      if (size.value + routineCount > ROUTINE_LIMITS.paid)
        return { error: giftMessages.routineCapacity }
```

**`lib/teammates.ts:101-105`** Match the existing Drizzle transaction parameter type.

```ts
// same writes inside its claim transaction so a partial team can't commit.
export async function insertTeammate(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  userId: string,
  data: BotInsert,
```

**`tests/routine-runs.test.ts:445-451`** The current regression exercises sequential requests only.

```ts
test("plan limits: the free plan gets three routines, a paid plan fifty", async () => {
  for (const id of ["free_1", "free_2", "free_3"])
    await lib.createRoutine(FREE, input("bot_free", id))
  await assert.rejects(
    lib.createRoutine(FREE, input("bot_free", "free_4")),
    /free plan includes three routines/
  )
```

`lib/routine-policy.ts:13,418–423` owns limits and existing error messages. `services/quick-setup.ts:242–250` provides a stable request ID. `lib/routines.ts:142–188` currently creates a fallback direct chat in its own transaction. `watchEvent` at 245–278 creates a remote trigger and cleans up on failure. The database transaction must end before contacting providers.

## Scope

Only edit the files below, this plan's execution record and your index row. Create only files marked new.

- `lib/routines.ts`
- `tests/routine-runs.test.ts`
- `tests/routine-events.test.ts`
- `tests/gifts.test.ts`

Keep out of scope — Changing the gift claim implementation, event admission and delivery deduplication, cron dispatch, schedule math, paid limits, entitlement caching and existing API errors. Keep plans 004–005 intact. No schema changes, migrations, new packages or mobile edits.

## Commands and constraints

Use the existing pnpm installation and lockfile. CI runs Node 24. Check tool availability with `pnpm --version` and `node --version`. Do not reinstall dependencies. Read the applicable installed Next.js 16 guide under `node_modules/next/dist/docs/01-app/01-getting-started/` before coding (02-project-structure.md). Use strict TypeScript and match the existing style.
Worker imports must stay independent of Next.js, Clerk's Next integration and Sentry's Next SDK. Read `docs/autonomy.md` before changing routine, approval or activity behavior.

Use `node:test` and `node:assert/strict` under tsx. Keep all tests offline. Follow `tests/helpers/test-db.ts:12–35`. Start PGlite in before(), dynamically import the DB and its consumers afterwards and stop the database in after(). No real provider, secrets or environment file.

| Gate | Command | Expected |
|---|---|---|
| Focused | `pnpm exec tsx --test tests/routine-runs.test.ts tests/routine-events.test.ts tests/gifts.test.ts tests/quick-setup-service.test.ts` | Exit 0 after implementation |
| Lint | `pnpm exec eslint lib/routines.ts tests/routine-runs.test.ts tests/routine-events.test.ts tests/gifts.test.ts` | Exit 0 |
| Format | `pnpm exec prettier --check lib/routines.ts tests/routine-runs.test.ts tests/routine-events.test.ts tests/gifts.test.ts` | Exit 0 for edited files |
| Typecheck | `pnpm typecheck --incremental false` | Exit 0 |
| Offline suite | `pnpm test` | Exit 0, no failures |
| Build | `pnpm build` | CI only for this scope. Exit 0 with Next and the custom server bundle. Do not start a second server. |

## Steps

### 1. Reproduce the last-slot race

In tests/routine-runs.test.ts seed isolated users with fresh accountPlans and direct chats using the existing before hook and input builder. Set up two of three Free slots, then run two distinct creates via Promise.allSettled. Assert one success, one existing limit error and three rows. Add a same-request pair with two successful responses for one ID.

Run `pnpm exec tsx --test tests/routine-runs.test.ts`. Expect the distinct-request test to expose four persisted rows on the old implementation. If scheduling masks it, coordinate the concurrent calls at the preflight boundary using an injected test barrier outside the transaction.

### 2. Make chat selection transaction-aware

Change the private routineChat helper to accept the Drizzle transaction as its first parameter. Use that transaction for supplied membership checks, latest direct lookup and fallback chat plus membership insertion. Remove its nested db.transaction. First wrap the current call in a short transaction while preserving the red capacity test. Never use the global db inside that callback. PGlite provides one app connection.

Run `pnpm exec tsx --test tests/routine-events.test.ts tests/quick-setup-service.test.ts`. Expect both suites green without hanging on a pool checkout.

### 3. Serialize admission and recheck retries

Keep the owner-scoped early retry path. Run input parsing, bot authorization, account plan and all provider reads outside the transaction. In one db.transaction acquire pg_advisory_xact_lock with the exact team key shown above. Use a separate statement AFTER acquiring it to re-read the owner-scoped routine ID, returning an existing row immediately even at capacity. Recheck bot ownership with tx. Count rows through tx, call assertRoutineCapacity, validate the schedule and compute nextRunAt before allocating a chat. Call routineChat(tx, …) then insert with returning in that same transaction. Return a typed row plus a fresh-insert boolean. On conflict fetch by owner and ID inside tx. Never call a global-db helper there. Only the winning new event row calls watchEvent after commit. Preserve publicRoutine and the existing cleanup path.

Run `pnpm exec tsx --test tests/routine-runs.test.ts`. Expect the last-slot and duplicate tests to pass, including the cap of fifty.

### 4. Cover competing paths

In tests/routine-events.test.ts count calls to fakeTriggers for duplicate creation and verify a failed trigger frees its slot. In tests/gifts.test.ts use a Free claimant with two routines and an otherwise eligible gift adding 48 routines. Race a third ordinary creation on an existing bot against the claim. Verify the two legal serial outcomes and rollback semantics. Use independent fixtures and a fake getPlan for the gift. Run all four focused suites.

Run `pnpm exec tsx --test tests/routine-runs.test.ts tests/routine-events.test.ts tests/gifts.test.ts tests/quick-setup-service.test.ts`. Expect exit 0 with all selected tests passing.

## Test plan

Free 2/3 and paid 49/50 each admit one distinct creation. At capacity a known request returns its original row. A rejected request leaves no extra fallback chat. Invalid bot or chat ownership still fails. A gift racing a normal creation yields either 3 and a refused gift or 50 and a rejected ordinary create. Check paused rows count, no extra trigger creation and no leaked transaction. PGlite serializes queries, so its results alone cannot prove real PostgreSQL lock contention. Review that both writers use exactly the same advisory key and that all count/insert operations use tx.

## Done criteria

- [x] All local gates above exit 0, including the focused check. Record the commands, actual counts and any CI-only checks left to run.
- [x] Each concurrency case asserts both response outcomes and final row counts. The event trigger is called once for a successful duplicate and never inside the transaction.
- [x] `git diff --check` exits 0 for your changes. Compare `git status --short` with the initial snapshot, including untracked files. Only the permitted paths changed in this task.
- [x] Add evidence under Execution record and set the matching index row to DONE after local checks pass. If blocked, mark BLOCKED with the reason. Track live release separately.

## STOP conditions

Stop if another writer inserts ordinary routines without the team lock, if any code already holds the same session lock while calling createRoutine, or if implementing the transaction would require network work inside it. Never use a process-local mutex as a substitute.

## Maintenance and release

New routine creation entry points must share this lock and check the ID before counting. Keep provider registration outside it. A provider failure during simultaneous retries is a distinct lifecycle problem, separate from quota enforcement.

A production release needs a separate Trigger.dev worker deployment alongside Railway. A main push deploys Railway automatically. Report this to the owner and leave release actions for explicit authorization.

## Execution record

Local verification complete on Node 26.3.0. Reproduced 4 and 51 persisted routines before the change. Intermediate suites passed 23 and 27 tests. The final checks cover ordinary and gift creation, duplicate event registration and rollback. Verified identical account lock keys by inspection. PGlite cannot establish lock contention across independent production connections.

- `pnpm exec tsx --test tests/routine-runs.test.ts tests/routine-events.test.ts tests/gifts.test.ts tests/quick-setup-service.test.ts` passed (70 tests).
- Scoped ESLint and Prettier checks passed on the changed TypeScript files.
- `pnpm typecheck --incremental false` passed. `pnpm exec tsx --test --test-concurrency=3 tests/*.test.ts tests/*.test.tsx components/landing/bot/*.test.ts` (the pnpm test file set with bounded concurrency) passed (1425 tests, zero failures) in an isolated copy of the cumulative source at this step.
- `git diff --check` passed. The production build remains a CI check. No deployment or live provider verification was performed.
