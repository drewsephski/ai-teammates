# Plan 026 — Stop paid computer continuations when computer time is spent

> Read the full plan, run the drift check, then work through the gates in order. Record results here and update only row 026 in `plans/README.md` unless the reviewer maintains the index.

## Status

- DONE · Finding #7 · P1 · Correctness · usage
- Effort S (hours) · Change risk LOW · Confidence HIGH
- Dependencies — None
- Planned at commit `60b0698`, 2026-12-21 (America/Chicago)

## Drift check and Git workflow

Run first from the root of `ai-teammates`. Compare committed, staged, unstaged and new paths to the excerpts below. Expected changes from earlier work are acceptable only when the required behavior still holds. Preserve other sessions’ edits and existing index entries.

```sh
git status --short --branch
git diff --stat 60b0698..HEAD -- trigger/chat.ts lib/turn-continuation.ts tests/turn-continuation.test.ts plans/026-count-paid-computer-steps.md plans/README.md
git diff HEAD -- trigger/chat.ts lib/turn-continuation.ts tests/turn-continuation.test.ts
```

Stay on the current branch. Leave changes uncommitted. No branches, worktrees, stash, pushes, issues, releases, live checks, production database access or shared server restarts. Keep credentials and environment contents out of output.

## Why this matters

Only free plans increment computerCalls. When a paid or gifted turn reaches a time or step cap, the continuation gate treats its desktop task as text-only. That can start extra model work after desktop allowance reaches zero. Later tool checks remain in place, so this finding does not establish extra sandbox usage.

## Current state

**`trigger/chat.ts:480–487`** The free-tier short circuit prevents the increment on other plans. The turn resets the count at 414.

```ts
      const getComputerId = async (holdMs?: number) => {
        if (
          plan.tier === "free" &&
          ++turnModelUsage.computerCalls > FREE_COMPUTER_CALLS_PER_TURN
        )
          throw new Error(
            `The free plan allows ${FREE_COMPUTER_CALLS_PER_TURN} computer steps per reply. Stop using the computer now and report what you've done so far.`
          )
```

**`trigger/chat.ts:1161–1166`** The continuation gate uses the count and refreshed sandbox allowance.

```ts
            allowanceLeft:
              (turnModelUsage.chatgpt || after.remaining.ai > 0) &&
              // Computer work can't go on without computer time
              (turnModelUsage.computerCalls === 0 ||
                after.remaining.sandbox > 0),
            free: after.tier === "free",
```

**`lib/turn-continuation.ts:94–106`** Keep existing finish, pause, depth and identity gates.

```ts
  const limit = turn.free ? MAX_FREE_TURN_CONTINUATIONS : MAX_TURN_CONTINUATIONS
  return (
    turn.capReached &&
    turn.lastFinishReason === "tool-calls" &&
    !turn.failed &&
    !turn.stopped &&
    !turn.approvalRequested &&
    !turn.waitingForPerson &&
    !turn.spendCapReached &&
    !turn.computerBusy &&
    turn.allowanceLeft &&
    continuationDepth(turn.messageId) < limit &&
    !turn.responsePartTypes.some((type) => PAUSING_PARTS.has(type))
```

**`tests/turn-continuation.test.ts:20–33`** Build the test matrix from the eligible cutoff fixture.

```ts
const cutOff = {
  capReached: true,
  lastFinishReason: "tool-calls",
  failed: false,
  stopped: false,
  approvalRequested: false,
  waitingForPerson: false,
  spendCapReached: false,
  computerBusy: false,
  allowanceLeft: true,
  free: false,
  messageId: "msg_1",
  responsePartTypes: ["text", "tool-bash"],
}
```

## Scope

Edit only the following paths, plus this plan’s execution record and its index row.

- `trigger/chat.ts`
- `lib/turn-continuation.ts`
- `tests/turn-continuation.test.ts`

**Out of scope** — No edits to usage metering, payment plans, E2B lifetimes, provider selection, tool authorization, the maximum continuation depth or UI.

## Conventions and tools

Use the existing pnpm 10 workspace and strict TypeScript. Target Node 24. Use installed dependencies without reinstalling. Read `node_modules/next/dist/docs/01-app/01-getting-started/02-project-structure.md` before coding. Review `docs/autonomy.md` for the affected lifecycle. Load the `trigger-authoring-chat-agent` skill before editing `trigger/chat.ts`. Keep worker code free of Next.js runtime imports. Retain the managed stream, session binding, stored message shapes and endRun behavior.

Use `node:test` and `node:assert/strict` with the existing tsx runner. No environment file, real messages, external providers or spent credits.

## Commands and expected results

| Purpose | Command | Success |
|---|---|---|
| Toolchain | `pnpm --version && node --version` | Both available |
| Focused | `pnpm exec tsx --test tests/turn-continuation.test.ts tests/turn-spend.test.ts tests/step-accounting.test.ts` | Exit 0 after the fix |
| Lint | `pnpm exec eslint trigger/chat.ts lib/turn-continuation.ts tests/turn-continuation.test.ts` | Exit 0 |
| Format | `pnpm exec prettier --check trigger/chat.ts lib/turn-continuation.ts tests/turn-continuation.test.ts` | All edited TypeScript passes |
| Type check | `pnpm typecheck --incremental false` | Exit 0 |
| Offline suite | `pnpm test` | Zero failures |
| CI build | `pnpm build` | Next.js and custom server bundle both succeed on Node 24 |

Limit formatting to files this plan actually changes. CI builds use placeholder configuration. Report the build separately if it was not run locally. An expected failing regression below is a baseline observation, never a passing final gate.

## Steps

### 1. Isolate the existing decision

- In `lib/turn-continuation.ts` extract a pure typed calculation for advancing the computer request counter and applying the free step limit, plus the remaining-allowance predicate if necessary.
- Wire both through getComputerId and onTurnComplete in `trigger/chat.ts` while preserving the current behavior for this characterization step. Pass a count and plan values, never a provider instance.
- Keep the per-turn reset, the existing constant and the error text.

**Verify** — `pnpm exec tsx --test tests/turn-continuation.test.ts tests/turn-spend.test.ts`

Existing tests pass. The worker and tests must use the same calculation.

### 2. Exercise the missing paid path

- In `tests/turn-continuation.test.ts` feed a real counter transition into the allowance predicate and shouldContinueTurn.
- Start at zero, make one computer request, exhaust sandbox seconds, leave AI allowance available and assert false for paid and gifted paid plans. Also exercise ChatGPT-funded model use and a text-only task.
- Do not hard-code allowanceLeft to the desired answer.

**Verify** — `pnpm exec tsx --test tests/turn-continuation.test.ts`

The paid computer case fails with the old increment. The text-only case still continues.

### 3. Count attempts across tiers

- Increment once for every getComputerId invocation before applying the free-only ceiling. Preserve the existing free last-allowed and first-refused boundaries.
- Positive computer time is required after any such request even with ChatGPT funding. Test positive time, zero time, repeated paid requests beyond the free ceiling and an independent next turn starting at zero.

**Verify** — `pnpm exec tsx --test tests/turn-continuation.test.ts tests/turn-spend.test.ts tests/step-accounting.test.ts`

All cases pass. Only free requests hit the per-reply ceiling. Nobody continues desktop work with zero seconds.

## Test plan

- Assert exhausted AI blocks Krafty-funded work independently. ChatGPT changes only the AI allowance check. Gifts remain paid with their own refreshed seconds.
- Verify pauses, approvals, depth caps, takeover and busy-computer gates retain their existing behavior.

## Done criteria

- [x] `pnpm exec tsx --test tests/turn-continuation.test.ts tests/turn-spend.test.ts tests/step-accounting.test.ts` exits 0 with the new assertions active.
- [x] Scoped ESLint and Prettier checks above exit 0.
- [x] `pnpm typecheck --incremental false` and `pnpm test` exit 0. Record totals and any separate CI build result.
- [x] `git diff --check -- trigger/chat.ts lib/turn-continuation.ts tests/turn-continuation.test.ts` exits 0. Compare `git status --short` with the initial inventory to verify all new edits are in scope.
- [x] Record verification below, then mark row 026 DONE in `plans/README.md`. Keep release status separate.

## STOP conditions

Stop if a tool path increments the same request twice or changing the counter would charge for attempts. The counter is a continuation signal, separate from the ledger.

Stop and report conflicting drift, a failed gate that persists after a reasonable correction, or a required edit beyond scope. Record the failing command and the smallest unresolved decision. Never discard another session’s work.

## Maintenance and release

Keep the attempt count independent of tier-specific enforcement when adding tools. Consider this gate whenever the worker changes cap handling.

Trigger.dev worker required. Check Railway imports of the shared helper before release.

## Execution record

Verified locally on main at `60b0698` plus the uncommitted queue. 24 focused tests and 1465 full-suite tests passed. Scoped ESLint, Prettier, non-incremental type checking and diff checks passed. The combined local Node 24 production build passed with CI placeholders. Hosted CI and release checks remain pending.
