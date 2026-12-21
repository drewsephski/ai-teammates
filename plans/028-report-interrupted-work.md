# Plan 028 — Report interrupted work accurately in routine history and notifications

> Read the full plan, run the drift check, then work through the gates in order. Record results here and update only row 028 in `plans/README.md` unless the reviewer maintains the index.

## Status

- DONE · Finding #9 · P1 · Correctness · activity
- Effort M (about one day) · Change risk MED · Confidence HIGH
- Dependencies — None
- Planned at commit `60b0698`, 2026-12-21 (America/Chicago)

## Drift check and Git workflow

Run first from the root of `ai-teammates`. Compare committed, staged, unstaged and new paths to the excerpts below. Expected changes from earlier work are acceptable only when the required behavior still holds. Preserve other sessions’ edits and existing index entries.

```sh
git status --short --branch
git diff --stat 60b0698..HEAD -- lib/turn-outcome.ts trigger/chat.ts tests/turn-outcome.test.ts docs/autonomy.md plans/028-report-interrupted-work.md plans/README.md
git diff HEAD -- lib/turn-outcome.ts trigger/chat.ts tests/turn-outcome.test.ts docs/autonomy.md
```

Stay on the current branch. Leave changes uncommitted. No branches, worktrees, stash, pushes, issues, releases, live checks, production database access or shared server restarts. Keep credentials and environment contents out of output.

## Why this matters

An unfinished tool step can hit the account limit or lose its continuation and still fall through to completed. A user Stop is also deliberately excluded from billing failures. Reporting success in these cases misleads people relying on unattended work. Separate completion reporting from credit eligibility.

## Current state

**`trigger/chat.ts:1050–1052`** This classification drives billing and must remain intact.

```ts
      const refused =
        error instanceof Error && error.message === USAGE_LIMIT_ERROR
      const failed = turnFailed({ error, refused, stopped, finishReason })
```

**`trigger/chat.ts:1192–1199`** Failed continuation enqueue resolves false. Both outcome and notification paths then run at 1203–1235.

```ts
          .then(
            () => true,
            (continueError: unknown) => {
              Sentry.captureException(continueError, {
                extra: { chatId, turn },
              })
              return false
            }
```

**`trigger/chat.ts:1633–1641`** Account exhaustion sets a flag. Step accounting failure also sets it at 1599–1602.

```ts
              const spent =
                !chatgptSelected &&
                (turnModelUsage.remaining <= 0 ||
                  turnModelUsage.cost +
                    turnModelUsage.webCost +
                    turnModelUsage.consultationCost >=
                    usage.remaining.ai)
              if (spent) turnModelUsage.spendCapReached = true
              return spent
```

**`trigger/chat.ts:1863–1871`** The final activity branch treats neither flag as failure. routineTurnOutcome defaults to completed at 1739.

```ts
  const failed = turn.failed || turn.refused
  const title = failed
    ? `${name} couldn't finish`
    : `${name} finished${origin === "routine" ? " a routine" : ""}`
  const body = turn.refused
    ? "Your AI allowance ran out before the work was done."
    : failed
      ? "Something went wrong. Open the chat to retry."
      : text || "Open the chat to see the result."
```

**`lib/turn-continuation.ts:67–73`** These tool endings are deliberate. Do not infer interruption from tool-calls alone.

```ts
// Tool parts that end a turn on purpose: the bot is waiting on someone
const PAUSING_PARTS = new Set([
  "tool-askUser",
  "tool-createTeammate",
  "tool-createGroupChat",
  "tool-delegateToTeammate",
])
```

**`tests/turn-spend.test.ts:52–56`** Retain this billing behavior.

```ts
test("a model that failed partway is a failed turn, a stopped or refused one isn't", () => {
  const base = { refused: false, stopped: false }
  assert.equal(turnFailed({ ...base, finishReason: "stop" }), false)
  assert.equal(turnFailed({ ...base, finishReason: "tool-calls" }), false)
  assert.equal(turnFailed({ ...base, finishReason: "length" }), false)
```

## Scope

Edit only the following paths, plus this plan’s execution record and its index row.

- `lib/turn-outcome.ts` (create)
- `trigger/chat.ts`
- `tests/turn-outcome.test.ts` (create)
- `docs/autonomy.md`

**Out of scope** — No new public activity kinds, billing or refund edits, allowance increases, provider retries, notification channels or changes to existing continuation IDs.

## Conventions and tools

Use the existing pnpm 10 workspace and strict TypeScript. Target Node 24. Use installed dependencies without reinstalling. Read `node_modules/next/dist/docs/01-app/01-getting-started/02-project-structure.md` before coding. Review `docs/autonomy.md` for the affected lifecycle. Load the `trigger-authoring-chat-agent` skill before editing `trigger/chat.ts`. Keep worker code free of Next.js runtime imports. Retain the managed stream, session binding, stored message shapes and endRun behavior.

Use `node:test` and `node:assert/strict` with the existing tsx runner. No environment file, real messages, external providers or spent credits. In database tests start `startTestDatabase()` in before(), then dynamically import the database and services. Stop it in after(). Scope every query by the authenticated owner.

## Commands and expected results

| Purpose | Command | Success |
|---|---|---|
| Toolchain | `pnpm --version && node --version` | Both available |
| Focused | `pnpm exec tsx --test tests/turn-outcome.test.ts tests/turn-continuation.test.ts tests/turn-spend.test.ts tests/turn-credit-settlement.test.ts tests/routine-runs.test.ts` | Exit 0 after the fix |
| Lint | `pnpm exec eslint lib/turn-outcome.ts trigger/chat.ts tests/turn-outcome.test.ts` | Exit 0 |
| Format | `pnpm exec prettier --check lib/turn-outcome.ts trigger/chat.ts tests/turn-outcome.test.ts` | All edited TypeScript passes |
| Type check | `pnpm typecheck --incremental false` | Exit 0 |
| Offline suite | `pnpm test` | Zero failures |
| CI build | `pnpm build` | Next.js and custom server bundle both succeed on Node 24 |

Limit formatting to files this plan actually changes. CI builds use placeholder configuration. Report the build separately if it was not run locally. An expected failing regression below is a baseline observation, never a passing final gate.

## Steps

### 1. Characterize the reporting decision

- Create `lib/turn-outcome.ts` with a pure typed function over normalized completion facts. In `tests/turn-outcome.test.ts` use node:test and strict assertions like `tests/turn-continuation.test.ts`.
- Cover ordinary stop finish reason versus the user pressing Stop, true model failures, refusal, pending approval, question, secret, takeover, delegation, busy desktop, budget, loop, another queued turn and successful final text.
- Start by moving current report classification into the helper, keeping existing detail and precedence.

**Verify** — `pnpm exec tsx --test tests/turn-outcome.test.ts tests/turn-spend.test.ts`

Characterization passes. Billing classifications and the existing budget and question decisions are unchanged.

### 2. Represent unfinished work explicitly

- In `trigger/chat.ts` distinguish continuation requested, enqueued, rejected and denied by limits. Track failed accounting separately from account exhaustion.
- Feed these facts plus stopped, lastFinishReason and intentional pauses to the helper. Catch failures from idempotency-key creation as well as the trigger call.
- Prefer waiting and explicit terminal results over generic fallbacks. A successfully enqueued continuation defers both reports.
- A failed enqueue, a still-working turn cut off without an eligible continuation, an explicit user stop or an unfinished step halted by allowance must never become completed.
- Use existing failed status with accurate neutral detail for interruptions, blocked for actionable waiting, and no success notification on user cancellation.
- An ordinary finished answer at the exact allowance boundary remains a success.

**Verify** — `pnpm exec tsx --test tests/turn-outcome.test.ts tests/turn-continuation.test.ts`

A table of new cases covers each reason, including a refused follow-up versus a successfully queued turn. No interrupted case emits a success.

### 3. Consume one result in both reporting paths

- Compute the decision once after queue resolution. Pass it to routineTurnOutcome or its replacement and reportUnattendedTurn.
- Map stopped work to a truthful title, preserve approval suppression, long-turn filtering and dedupe keys, and avoid duplicate pushes. Keep recordRoutineRunOutcome’s pending-approval override.
- Do not pass reporting-only failures into settlement. Exercise the real mapping functions, including activity kind and absence of a success body. Document the terminal states in `docs/autonomy.md`.

**Verify** — `pnpm exec tsx --test tests/turn-outcome.test.ts tests/turn-spend.test.ts tests/turn-credit-settlement.test.ts tests/routine-runs.test.ts`

All pass. A rejected continuation and allowance cutoff map consistently to history and activity with unchanged credit tests.

## Test plan

- Use a deterministic failed enqueue and no external worker. Assert the production mapping’s status, activity kind, message and suppression independently.
- Include a text answer on the final step, a tool requesting another step, exhausted continuation depth, usage lookup failure and a user cancellation. The existing monetary failure suite must remain unchanged.

## Done criteria

- [x] `pnpm exec tsx --test tests/turn-outcome.test.ts tests/turn-continuation.test.ts tests/turn-spend.test.ts tests/turn-credit-settlement.test.ts tests/routine-runs.test.ts` exits 0 with the new assertions active.
- [x] Scoped ESLint and Prettier checks above exit 0.
- [x] `pnpm typecheck --incremental false` and `pnpm test` exit 0. Record totals and any separate CI build result.
- [x] `git diff --check -- lib/turn-outcome.ts trigger/chat.ts tests/turn-outcome.test.ts docs/autonomy.md` exits 0. Compare `git status --short` with the initial inventory to verify all new edits are in scope.
- [x] Record verification below, then mark row 028 DONE in `plans/README.md`. Keep release status separate.

## STOP conditions

Stop if the SDK does not expose sufficient evidence to distinguish successful completion from interruption. Do not use text heuristics, assume every tool step failed or change monetary settlement.

Stop and report conflicting drift, a failed gate that persists after a reasonable correction, or a required edit beyond scope. Record the failing command and the smallest unresolved decision. Never discard another session’s work.

## Maintenance and release

Keep future stop reasons exhaustive in the pure mapping. Expect earlier plan 026 to have changed the allowance predicate. Consume its current result without reverting its counter fix.

Trigger.dev worker and any shared Railway runtime found in the import check.

## Execution record

Verified locally on main at `60b0698` plus the uncommitted queue. 62 focused tests and 1471 full-suite tests passed. Scoped ESLint, Prettier, non-incremental type checking and diff checks passed. The combined local Node 24 production build passed with CI placeholders. Hosted CI and release checks remain pending.
