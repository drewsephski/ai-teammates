# Plan 010 — Retry failed turn credits without duplicating refunds

> Read the whole plan before editing. Run each check in order from the root of ai-teammates. Stop and report any unexpected result. Update only your row in the current section of plans/README.md and the execution record here.

## Status

- DONE · Finding #2 · P1 · billing
- Effort M (about a day) · Risk MED · Confidence HIGH
- Depends on no other plan.
- Planned at commit `0c938e4`, 2026-12-20 (America/Chicago)

## Drift check and Git workflow

Run these first. Compare the excerpts with the current files including uncommitted work. Expect no unexplained changes in scope. Earlier planned edits outside these excerpts and other index rows are fine. Preserve everyone's work. Stop on conflicting edits or changed assumptions.

```sh
git status --short --branch
git diff --stat 0c938e4..HEAD -- trigger/chat.ts lib/turn-credit-settlement.ts tests/turn-credit-settlement.test.ts tests/usage.test.ts plans/010-retry-turn-credits.md plans/README.md
git diff HEAD -- trigger/chat.ts lib/turn-credit-settlement.ts tests/turn-credit-settlement.test.ts tests/usage.test.ts
```

Stay on the current branch. Leave changes uncommitted. No branching, worktrees, stashing, pushes, releases or external issues. Never print credentials, read environment files into output, change a shared service or use a production database.

## Why this matters

The worker marks a refund settled before writing it. If the credit fails but the later charge succeeds, the second settlement call skips the refund. This breaks the failed-reply and repeated-step credit policy in `docs/autonomy.md:159–163`.

## Current state and conventions

**`trigger/chat.ts:290-297,304-312`** The flag changes before the database acknowledgement.

```ts
  if (!turnModelUsage.creditSettled) {
    turnModelUsage.creditSettled = true
    const credit = turnCredit({
      spent: turnSpend(),
      failed,
      repeated: turnModelUsage.stop === "loop" ? turnModelUsage.repeated : 0,
      stepSpends: turnModelUsage.stepSpends,
    })
// …
            amount: -credit,
            idempotencyKey: `${turnModelUsage.usageKey}:credit`,
          },
        ])
        turnModelUsage.credited = credit
      } catch (error) {
        Sentry.captureException(error, {
          extra: { usageKey: turnModelUsage.usageKey, credit },
        })
```

**`trigger/chat.ts:1100-1116`** Completion books the positive charge and has a second opportunity to settle.

```ts
      // A failed turn arrives without `usage`, but its steps spent all the same
      if (row && turnModelUsage.cost > 0) {
        await recordUsage([
          {
            userId: row.userId,
            kind: "ai",
            amount: turnModelUsage.cost,
            idempotencyKey: `ai:${runId}:${turn}`,
          },
        ])
      }
      // A turn that threw skipped onBeforeTurnComplete: give back what it
      // spent here. Its reply can't show the credit, the ledger has it.
      if (row)
        await settleTurnUsage({ failed }).catch((creditError: unknown) =>
          Sentry.captureException(creditError, { extra: { chatId, turn } })
        )
```

**`lib/usage.ts:232-240`** The ledger deduplicates on the idempotency key.

```ts
  const booked = db
    .$with("booked")
    .as(
      db
        .insert(usageEntries)
        .values(entries)
        .onConflictDoNothing({ target: usageEntries.idempotencyKey })
        .returning({ key: usageEntries.idempotencyKey })
    )
```

**`lib/turn-spend.ts:138-146`** Preserve this calculation in millionths of a dollar.

```ts
  const credit = turn.failed
    ? turn.spent
    : turn.repeated > 1
      ? turn.stepSpends
          .slice(-(turn.repeated - 1))
          .reduce((sum, spend) => sum + spend, 0)
      : 0
  return Math.max(0, Math.min(turn.spent, Math.round(credit)))
}
```

**`tests/usage.test.ts:149-157`** Follow the existing same-key replay test.

```ts
  // Retried with the same key: counted once
  await usage.recordUsage([
    {
      userId: "credited",
      kind: "ai",
      amount: -55_000,
      idempotencyKey: "ai:run_1:0:credit",
    },
  ])
```

The worker resets turn state at `trigger/chat.ts:401–435`. Use the injected callback style of `lib/step-accounting.ts:6–15` for an isolated helper. Preserve the design requirement from `DESIGN.md:313`, “never imply a credit the reply doesn't carry.” Keep routine spend net of acknowledged credit.

## Scope

Only edit the files below, this plan's execution record and your index row. Create only files marked new.

- `trigger/chat.ts`
- `lib/turn-credit-settlement.ts` (new)
- `tests/turn-credit-settlement.test.ts` (new)
- `tests/usage.test.ts`

Keep out of scope — Pricing, positive charges, holds, turn failure classification, loop detection, usage keys, continuation behavior, component rendering and historical ledger repair. No schema changes, migrations, new packages or mobile edits.

## Commands and constraints

Use the existing pnpm installation and lockfile. CI runs Node 24. Check tool availability with `pnpm --version` and `node --version`. Do not reinstall dependencies. Read the applicable installed Next.js 16 guide under `node_modules/next/dist/docs/01-app/01-getting-started/` before coding (02-project-structure.md). Use strict TypeScript and match the existing style.

Before editing `trigger/chat.ts`, load the repository's `trigger-authoring-chat-agent` skill. Keep the managed streamText, tool declarations, transcript storage, message IDs, session checks and endRun lifecycle intact. Worker imports must stay independent of Next.js, Clerk's Next integration and Sentry's Next SDK. Read `docs/autonomy.md` before changing routine, approval or activity behavior.

Use `node:test` and `node:assert/strict` under tsx. Keep all tests offline. Follow `tests/helpers/test-db.ts:12–35`. Start PGlite in before(), dynamically import the DB and its consumers afterwards and stop the database in after(). No real provider, secrets or environment file.

| Gate | Command | Expected |
|---|---|---|
| Focused | `pnpm exec tsx --test tests/turn-credit-settlement.test.ts tests/turn-spend.test.ts tests/usage.test.ts` | Exit 0 after implementation |
| Lint | `pnpm exec eslint trigger/chat.ts lib/turn-credit-settlement.ts tests/turn-credit-settlement.test.ts tests/usage.test.ts` | Exit 0 |
| Format | `pnpm exec prettier --check trigger/chat.ts lib/turn-credit-settlement.ts tests/turn-credit-settlement.test.ts tests/usage.test.ts` | Exit 0 for edited files |
| Typecheck | `pnpm typecheck --incremental false` | Exit 0 |
| Offline suite | `pnpm test` | Exit 0, no failures |
| Build | `pnpm build` | CI only for this scope. Exit 0 with Next and the custom server bundle. Do not start a second server. |

## Steps

### 1. Isolate the existing settlement state

Extract the credit portion of settleTurnUsage into `lib/turn-credit-settlement.ts` with an injected async recording callback. Keep turnCredit in lib/turn-spend.ts. Give each turn its own helper instance, initialized in the existing state setup and reset on every onTurnStart. Keep receipt writing and Sentry in trigger/chat.ts. First characterize successful, zero-credit and duplicate-hook behavior in the new test file.

Run `pnpm exec tsx --test tests/turn-credit-settlement.test.ts tests/turn-spend.test.ts`. Expect all baseline accounting cases to pass.

### 2. Exercise transient failure

Add a fake that rejects its first write before persistence and acknowledges its second. Call the helper as onBeforeTurnComplete and then onTurnComplete would. Assert zero acknowledged credit after failure and exactly one acknowledged refund on completion. Also test a thrown turn with only the completion hook.

Run `pnpm exec tsx --test tests/turn-credit-settlement.test.ts`. Expect the transient recovery assertion to fail against the early settled flag.

### 3. Acknowledge only a successful write

Use a per-turn pending entry with immutable owner, negative amount and `${usageKey}:credit` key. Serialize overlapping attempts with a single in-flight promise. Clear it on rejection and leave the entry pending. Publish credited only after recordUsage resolves. Keep zero-credit decisions free of I/O and never finalize a positive credit without a valid owner. Preserve the original key and amount after an ambiguous acknowledgement. Allow at most two attempts total, using the completion hook for the second, or one bounded retry there when the first hook was skipped. Capture terminal errors with the existing sanitized metadata. Never replay tools, model steps or the positive charge. Keep the earlier receipt truthful if the retry only succeeds after it was emitted.

Run `pnpm exec tsx --test tests/turn-credit-settlement.test.ts`. Expect every case green, at most two writes on failure and one acknowledged amount.

### 4. Prove database idempotency

In tests/usage.test.ts use a fresh plan and the real recordUsage. Simulate commit then lost acknowledgement by throwing once after the database write. Retry through the same helper, book the ordinary spend and query the ledger and remaining allowance. Run all focused suites.

Run `pnpm exec tsx --test tests/turn-credit-settlement.test.ts tests/turn-spend.test.ts tests/usage.test.ts`. Expect exit 0 with all selected tests passing.

## Test plan

Test failure before commit, lost response after commit, permanent failure (zero claimed, bounded attempts), duplicate successful callbacks, concurrent callbacks, turn reset, no first hook, refusal, stop, successful non-loop and partial loop credit. Verify a credit of 55,000 against charges of 40,000 and 15,000 leaves net zero with one credit row. A second key must settle independently.

## Done criteria

- [x] All local gates above exit 0, including the focused check. Record the commands, actual counts and any CI-only checks left to run.
- [x] Both transient paths recover, the database has exactly one negative row for the turn key and permanently failed writes never appear as acknowledged.
- [x] `git diff --check` exits 0 for your changes. Compare `git status --short` with the initial snapshot, including untracked files. Only the permitted paths changed in this task.
- [x] Add evidence under Execution record and set the matching index row to DONE after local checks pass. If blocked, mark BLOCKED with the reason. Track live release separately.

## STOP conditions

Stop if the same credit key can represent different owners or amounts, the second hook can run before the first entry is known, or recovery would require mutating persisted replies or replaying a model call. Report any unhandled permanent outage separately.

## Maintenance and release

Future charges included in turnSpend must enter before credit computation. This handles transient failures in a live worker. Process death and durable reconciliation remain separate work.

A production release needs a separate Trigger.dev worker deployment. A main push deploys Railway automatically. Report this to the owner and leave release actions for explicit authorization.

## Execution record

Local verification complete on Node 26.3.0. The receipt failure and skipped-hook cases failed before the fix. The database test recorded exactly one credit after a lost acknowledgement. The two-attempt bound applies to a live turn. Durable reconciliation after process death remains outside scope.

- `pnpm exec tsx --test tests/turn-credit-settlement.test.ts tests/turn-spend.test.ts tests/usage.test.ts` passed (29 tests).
- Scoped ESLint and Prettier checks passed on the changed TypeScript files.
- `pnpm typecheck --incremental false` passed. `pnpm exec tsx --test --test-concurrency=3 tests/*.test.ts tests/*.test.tsx components/landing/bot/*.test.ts` (the pnpm test file set with bounded concurrency) passed (1417 tests, zero failures) in an isolated copy of the cumulative source at this step.
- `git diff --check` passed. The production build remains a CI check. No deployment or live provider verification was performed.
