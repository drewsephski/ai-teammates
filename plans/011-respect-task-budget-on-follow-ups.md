# Plan 011 — Stop paid suggestions when a task reaches its budget

> Read the whole plan before editing. Run each check in order from the root of ai-teammates. Stop and report any unexpected result. Update only your row in the current section of plans/README.md and the execution record here.

## Status

- DONE · Finding #6 · P1 · billing
- Effort S (hours) · Risk LOW · Confidence HIGH
- Depends on [010](010-retry-turn-credits.md). Finish its settlement checks first. Keep its new credit handling unchanged.
- Planned at commit `0c938e4`, 2026-12-20 (America/Chicago)

## Drift check and Git workflow

Run these first. Compare the excerpts with the current files including uncommitted work. Expect no unexplained changes in scope. Earlier planned edits outside these excerpts and other index rows are fine. Preserve everyone's work. Stop on conflicting edits or changed assumptions.

```sh
git status --short --branch
git diff --stat 0c938e4..HEAD -- trigger/chat.ts lib/chat-follow-ups.ts tests/chat-follow-ups.test.ts plans/011-respect-task-budget-on-follow-ups.md plans/README.md
git diff HEAD -- trigger/chat.ts lib/chat-follow-ups.ts tests/chat-follow-ups.test.ts
```

Stay on the current branch. Leave changes uncommitted. No branching, worktrees, stashing, pushes, releases or external issues. Never print credentials, read environment files into output, change a shared service or use a production database.

## Why this matters

A final text step can reach the bot's per-task limit and still start a separate paid suggestion call. The existing check covers the account balance. The budget is cumulative across continuations and applies independently of the remaining account allowance.

## Current state and conventions

**`trigger/chat.ts:945-955,982-987`** The optional call currently checks account spend and the incoming message ID.

```ts
      async function suggestFollowUps() {
        const config = turnModelUsage.followUps
        if (
          !config ||
          turnModelUsage.waitingForPerson ||
          turnModelUsage.spendCapReached ||
          // Nobody is watching a routine run to tap a suggestion
          unattendedOrigin(turnModelUsage.messageId) === "routine" ||
          stopped ||
          error ||
          finishReason !== "stop" ||
// …
            const unrecordedCost = turnModelUsage.cost - turnModelUsage.held
            if (currentUsage.remaining.ai - unrecordedCost < 10_000) return
            const suggestions = await generateChatFollowUps({
              signal: config.signal,
              model: followUpModel({ anthropic: config.anthropic }),
              messages: uiMessages,
```

**`trigger/chat.ts:1619-1625`** The main stop condition uses cumulative spend.

```ts
            () => {
              const reached = taskBudgetReached(
                turnModelUsage.budget,
                turnModelUsage.priorSpend + turnSpend()
              )
              if (reached) turnModelUsage.stop = "budget"
              return reached
```

**`lib/turn-spend.ts:176-181`** Reuse this inclusive comparison.

```ts
export function taskBudgetReached(
  budget: number | null | undefined,
  spent: number
) {
  return budget != null && budget > 0 && spent >= budget
}
```

**`lib/routine-policy.ts:605-611`** A decision message has a different origin from a scheduled message.

```ts
export function unattendedOrigin(rawMessageId: string | undefined) {
  // A continuation turn has the standing of the message that started its task
  const messageId = rootMessageId(rawMessageId)
  if (!messageId) return undefined
  if (messageId.startsWith("routine_")) return "routine" as const
  if (messageId.startsWith("brief_")) return "delegation" as const
  if (messageId.startsWith("approval_")) return "approval" as const
```

**`tests/turn-spend.test.ts:179-183`** Use these exact boundary values.

```ts
test("the budget stops a task once it's reached, and only the listed limits are accepted", () => {
  assert.equal(taskBudgetReached(null, 10_000_000), false)
  assert.equal(taskBudgetReached(undefined, 10_000_000), false)
  assert.equal(taskBudgetReached(250_000, 249_999), false)
  assert.equal(taskBudgetReached(250_000, 250_000), true)
```

`components/bot-settings-form.tsx:336–340` says “The bot stops after the step that reaches it”. `docs/autonomy.md:61` excludes follow-up suggestions for routine runs. Suggestions use Krafty funding even when the primary reply uses ChatGPT. Keep `canSuggestFollowUps` for rendering persisted suggestions, separate from the new generation decision.

## Scope

Only edit the files below, this plan's execution record and your index row. Create only files marked new.

- `trigger/chat.ts`
- `lib/chat-follow-ups.ts`
- `tests/chat-follow-ups.test.ts`

Keep out of scope — Model pricing, budget amounts, UI display, response schemas, settlement, ChatGPT routing and unrelated approval history. Preserve the existing account reserve of 10,000 millionths. No schema changes, migrations, new packages or mobile edits.

## Commands and constraints

Use the existing pnpm installation and lockfile. CI runs Node 24. Check tool availability with `pnpm --version` and `node --version`. Do not reinstall dependencies. Read the applicable installed Next.js 16 guide under `node_modules/next/dist/docs/01-app/01-getting-started/` before coding (02-project-structure.md). Use strict TypeScript and match the existing style.

Before editing `trigger/chat.ts`, load the repository's `trigger-authoring-chat-agent` skill. Keep the managed streamText, tool declarations, transcript storage, message IDs, session checks and endRun lifecycle intact. Worker imports must stay independent of Next.js, Clerk's Next integration and Sentry's Next SDK. Read `docs/autonomy.md` before changing routine, approval or activity behavior.

Use `node:test` and `node:assert/strict` under tsx. Keep all tests offline. Use injected fakes and restore mocks after each test.

| Gate | Command | Expected |
|---|---|---|
| Focused | `pnpm exec tsx --test tests/chat-follow-ups.test.ts tests/generate-chat-follow-ups.test.ts tests/turn-spend.test.ts` | Exit 0 after implementation |
| Lint | `pnpm exec eslint trigger/chat.ts lib/chat-follow-ups.ts tests/chat-follow-ups.test.ts` | Exit 0 |
| Format | `pnpm exec prettier --check trigger/chat.ts lib/chat-follow-ups.ts tests/chat-follow-ups.test.ts` | Exit 0 for edited files |
| Typecheck | `pnpm typecheck --incremental false` | Exit 0 |
| Offline suite | `pnpm test` | Exit 0, no failures |
| Build | `pnpm build` | CI only for this scope. Exit 0 with Next and the custom server bundle. Do not start a second server. |

## Steps

### 1. Specify the optional-call decision

Add a pure exported `canFundFollowUps` to lib/chat-follow-ups.ts and tests beside canSuggestFollowUps. Pass budget, prior spend, current spend, already-stopped flag and a boolean for routine origin. Reject an explicit stop, a routine or taskBudgetReached(budget, priorSpend + currentSpend). Do not estimate the next call's price. Use the existing taskBudgetReached import from lib/turn-spend.ts.

Run `pnpm exec tsx --test tests/chat-follow-ups.test.ts`. Expect cases at, above and below the limit to pass with and without prior spend.

### 2. Apply before any optional work

In trigger/chat.ts suggestFollowUps, call the helper in the early-return condition before getChatBots, getUsage or generateChatFollowUps. Supply turnSpend(), priorSpend, budget and Boolean(turnModelUsage.stop). Evaluate unattendedOrigin with originMessageId falling back to messageId so an approval wake for a routine stays excluded. The resolved origin is set before generation at trigger/chat.ts:1355–1366. Preserve every other guard including aborts, account exhaustion, non-stop finishes, and the existing minimum balance check. Leave the final answer and credit bookkeeping intact.

Run `rg -n 'canFundFollowUps|const suggestions = await generateChatFollowUps' trigger/chat.ts`. Expect an import, one invocation inside the early guard and the existing later generation call, in that order.

### 3. Check continuation and normal behavior

Extend the focused cases to include a final text reply with no stop flag, a budget stop, ordinary approval and routine-origin approval. Use the existing reply fixture and a counting fake around the exported policy, checking the eligibility of persisted text separately. Run the focused tests.

Run `pnpm exec tsx --test tests/chat-follow-ups.test.ts tests/generate-chat-follow-ups.test.ts tests/turn-spend.test.ts`. Expect exit 0 with all selected tests passing.

## Test plan

With 250,000 as the budget, test 200,000 prior plus 49,999, 50,000 and 50,001 current. Expect eligibility only in the first case. Include null budget, loop stop, ordinary ChatGPT-funded reply, routine continuation and an approval whose resolved origin is a routine. Confirm ordinary suggestion parsing and existing stored suggestions are unaffected.

## Done criteria

- [x] All local gates above exit 0, including the focused check. Record the commands, actual counts and any CI-only checks left to run.
- [x] The new budget table passes and no follow-up call is eligible at or past the task threshold, even if stopWhen never ran on final text.
- [x] `git diff --check` exits 0 for your changes. Compare `git status --short` with the initial snapshot, including untracked files. Only the permitted paths changed in this task.
- [x] Add evidence under Execution record and set the matching index row to DONE after local checks pass. If blocked, mark BLOCKED with the reason. Track live release separately.

## STOP conditions

Stop if cumulative spend now includes the same prior turn twice, if the resolved origin is unavailable at this hook, or if the change would require modifying displayed historical suggestions.

## Maintenance and release

Keep optional post-answer calls subject to the same task policy as steps. A step that starts below the budget can still finish above it under current product rules.

A production release needs a separate Trigger.dev worker deployment. A main push deploys Railway automatically. Report this to the owner and leave release actions for explicit authorization.

## Execution record

Local verification complete on Node 26.3.0. Checked the inclusive budget boundary with prior spend, stopped tasks, routine approvals and stored suggestions. The worker guard runs before the optional generation call.

- `pnpm exec tsx --test tests/chat-follow-ups.test.ts tests/generate-chat-follow-ups.test.ts tests/turn-spend.test.ts` passed (26 tests).
- Scoped ESLint and Prettier checks passed on the changed TypeScript files.
- `pnpm typecheck --incremental false` passed. `pnpm exec tsx --test --test-concurrency=3 tests/*.test.ts tests/*.test.tsx components/landing/bot/*.test.ts` (the pnpm test file set with bounded concurrency) passed (1419 tests, zero failures) in an isolated copy of the cumulative source at this step.
- `git diff --check` passed. The production build remains a CI check. No deployment or live provider verification was performed.
