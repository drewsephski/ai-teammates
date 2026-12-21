# Plan 022 — Keep group routines bound to their assigned bot

> Read the full plan, run the drift check, then work through the gates in order. Record results here and update only row 022 in `plans/README.md` unless the reviewer maintains the index.

## Status

- DONE · Finding #3 · P1 · Correctness · automation
- Effort M (about one day) · Change risk MED · Confidence HIGH
- Dependencies — None
- Planned at commit `60b0698`, 2026-12-21 (America/Chicago)

## Drift check and Git workflow

Run first from the root of `ai-teammates`. Compare committed, staged, unstaged and new paths to the excerpts below. Expected changes from earlier work are acceptable only when the required behavior still holds. Preserve other sessions’ edits and existing index entries.

```sh
git status --short --branch
git diff --stat 60b0698..HEAD -- lib/routines.ts lib/routine-policy.ts trigger/chat.ts tests/routine-runs.test.ts tests/routine-policy.test.ts tests/routine-events.test.ts docs/autonomy.md plans/022-keep-routine-bot-identity.md plans/README.md
git diff HEAD -- lib/routines.ts lib/routine-policy.ts trigger/chat.ts tests/routine-runs.test.ts tests/routine-policy.test.ts tests/routine-events.test.ts docs/autonomy.md
```

Stay on the current branch. Leave changes uncommitted. No branches, worktrees, stash, pushes, issues, releases, live checks, production database access or shared server restarts. Keep credentials and environment contents out of output.

## Why this matters

A group edit removes membership without deleting the bot or chat. Both foreign keys survive. A scheduled message can then reach the first remaining bot with different instructions and a different task budget. Keep unattended work with its assigned teammate or explain why it did not run.

## Current state

**`services/chats.ts:618–625`** Group editing removes only the membership row. db/schema.ts lines 729–735 reference bot and chat independently.

```ts
    await tx
      .delete(chatMembers)
      .where(
        and(
          eq(chatMembers.chatId, chatId),
          notInArray(chatMembers.botId, botIds)
        )
      )
```

**`lib/routines.ts:149–162`** Match this creation-time owner and membership check at dispatch. checkRoutineRun at 437–447 currently checks only plan and usage.

```ts
  if (chatId) {
    const [member] = await tx
      .select({ chatId: chatMembers.chatId })
      .from(chatMembers)
      .innerJoin(chats, eq(chats.id, chatMembers.chatId))
      .where(
        and(
          eq(chatMembers.chatId, chatId),
          eq(chatMembers.botId, botId),
          eq(chats.userId, userId)
        )
      )
    if (!member) throw new Error("Chat not found")
    return chatId
```

**`lib/chat-dispatch.ts:147–148`** The dispatch option from lib/routines.ts line 690 carries the target into the worker.

```ts
        ...(options.botId && { metadata: { botId: options.botId } }),
      },
```

**`trigger/chat.ts:203–207`** The fallback is shared by tools and run. Tools may resolve before onTurnStart. The budget comes from bot.taskBudget at 1354.

```ts
  const bots = row?.members.map((member) => member.bot) ?? []
  const bot = bots.find((bot) => bot.id === botId) ?? bots[0]
  if (!row || !bot) throw new Error("Bot is not in this chat")

  return { chat: row, bots, bot }
```

**`tests/routine-runs.test.ts:28–40`** Capture the dispatch without using Trigger.dev.

```ts
function fakeDeps(options: { skip?: string; fail?: boolean } = {}) {
  const posts: { chatId: string; id: string; text: string; botId?: string }[] =
    []
  const checked: { userId: string; botId: string }[] = []
  const deps: Deps = {
    post: async (chatId, message, opts) => {
      if (options.fail) throw new Error("trigger.dev is down")
      posts.push({
        chatId,
        id: message.id,
        text: message.text,
        botId: opts?.botId,
      })
```

## Scope

Edit only the following paths, plus this plan’s execution record and its index row.

- `lib/routines.ts`
- `lib/routine-policy.ts`
- `trigger/chat.ts`
- `tests/routine-runs.test.ts`
- `tests/routine-policy.test.ts`
- `tests/routine-events.test.ts`
- `docs/autonomy.md`

**Out of scope** — No group deletion, auto-reassignment, new routine table, membership backfill, new mobile fields, or changes to handoff limits, session sealing or plan eligibility.

## Conventions and tools

Use the existing pnpm 10 workspace and strict TypeScript. Target Node 24. Use installed dependencies without reinstalling. Read `node_modules/next/dist/docs/01-app/01-getting-started/02-project-structure.md` before coding. Review `docs/autonomy.md` for the affected lifecycle. Load the `trigger-authoring-chat-agent` skill before editing `trigger/chat.ts`. Keep worker code free of Next.js runtime imports. Retain the managed stream, session binding, stored message shapes and endRun behavior.

Use `node:test` and `node:assert/strict` with the existing tsx runner. No environment file, real messages, external providers or spent credits. In database tests start `startTestDatabase()` in before(), then dynamically import the database and services. Stop it in after(). Scope every query by the authenticated owner.

## Commands and expected results

| Purpose | Command | Success |
|---|---|---|
| Toolchain | `pnpm --version && node --version` | Both available |
| Focused | `pnpm exec tsx --test tests/routine-runs.test.ts tests/routine-policy.test.ts tests/routine-events.test.ts tests/chat-session-binding.test.ts tests/api-v1-tenancy.test.ts` | Exit 0 after the fix |
| Lint | `pnpm exec eslint lib/routines.ts lib/routine-policy.ts trigger/chat.ts tests/routine-runs.test.ts tests/routine-policy.test.ts tests/routine-events.test.ts` | Exit 0 |
| Format | `pnpm exec prettier --check lib/routines.ts lib/routine-policy.ts trigger/chat.ts tests/routine-runs.test.ts tests/routine-policy.test.ts tests/routine-events.test.ts` | All edited TypeScript passes |
| Type check | `pnpm typecheck --incremental false` | Exit 0 |
| Offline suite | `pnpm test` | Zero failures |
| CI build | `pnpm build` | Next.js and custom server bundle both succeed on Node 24 |

Limit formatting to files this plan actually changes. CI builds use placeholder configuration. Report the build separately if it was not run locally. An expected failing regression below is a baseline observation, never a passing final gate.

## Steps

### 1. Prove the roster change

- In `tests/routine-runs.test.ts` seed an isolated paid owner, three bots and a group. Create a routine with the group chat option. Remove just the assigned membership as updateGroupChat does, keeping two members.
- Dispatch with fakeDeps and assert zero posts, skipped status, a readable reason and one activity. Also simulate an intact roster.

**Verify** — `pnpm exec tsx --test tests/routine-runs.test.ts`

The removed member currently still posts. The intact control posts the assigned bot ID.

### 2. Guard all dispatch paths

- In `lib/routines.ts` put a shared owner-scoped membership read in runRoutine before deps.check and before posting, including when dependencies are injected. Match chat, owner, bot and membership together.
- Reuse skip for a missing member with a plan-neutral message. A database error must propagate rather than impersonate a missing member.
- Preserve run IDs, event reservations, skip deduplication, recurring schedules and ordinary plan checks. Cover scheduled, Run now and event-dispatched paths in the respective suites.

**Verify** — `pnpm exec tsx --test tests/routine-runs.test.ts tests/routine-events.test.ts`

No removed bot posts. Re-adding it permits the next eligible run. Existing cap and retry tests pass.

### 3. Guard queued input at worker selection

- In `lib/routine-policy.ts` extract a browser-safe, typed selection rule. In `trigger/chat.ts` use it when resolving a requested member for tools and run.
- Distinguish an omitted target, where the first member is legitimate, from an explicit missing target on the live roster. Never silently substitute on an explicit stale selection.
- Retain session binding, ownership checks and valid handoffs. A stale queued routine must end without model or tool execution and settle through the existing failure or stopped-run path.
- Test the production selection helper in `tests/routine-policy.test.ts`, including unknown IDs, empty lists, a valid non-first bot, targetless preload and handoff to a current member.
- Document the dispatch and queue boundaries in `docs/autonomy.md`.

**Verify** — `pnpm exec tsx --test tests/routine-policy.test.ts tests/chat-session-binding.test.ts tests/routine-runs.test.ts`

All pass. A missing explicit target cannot yield another member and an omitted target still works.

## Test plan

- Verify skipped run history and summary belong to the requested owner. Exercise event dispatch without releasing a successfully recorded skip as a retryable failure.
- Test the remove-after-post case with a changed member list and a model-call counter. No tool can act for a fallback bot. Keep direct and empty-group behavior.

## Done criteria

- [x] `pnpm exec tsx --test tests/routine-runs.test.ts tests/routine-policy.test.ts tests/routine-events.test.ts tests/chat-session-binding.test.ts tests/api-v1-tenancy.test.ts` exits 0 with the new assertions active.
- [x] Scoped ESLint and Prettier checks above exit 0.
- [x] `pnpm typecheck --incremental false` and `pnpm test` exit 0. Record totals and any separate CI build result.
- [x] `git diff --check -- lib/routines.ts lib/routine-policy.ts trigger/chat.ts tests/routine-runs.test.ts tests/routine-policy.test.ts tests/routine-events.test.ts docs/autonomy.md` exits 0. Compare `git status --short` with the initial inventory to verify all new edits are in scope.
- [x] Record verification below, then mark row 022 DONE in `plans/README.md`. Keep release status separate.

## STOP conditions

Stop if the installed SDK loses the explicit target on queued messages or if throwing during tool preload strands subsequent valid inputs. Establish a validated per-turn guard before proceeding.

Stop and report conflicting drift, a failed gate that persists after a reasonable correction, or a required edit beyond scope. Record the failing command and the smallest unresolved decision. Never discard another session’s work.

## Maintenance and release

Membership checks at creation cannot cover a later edit. Keep dispatch and execution checks together and verify future tools use the same selected bot.

Railway and Trigger.dev. The worker guard covers jobs already queued when group membership changes.

## Execution record

Verified locally on main at `60b0698` plus the uncommitted queue. 118 focused tests and 1462 full-suite tests passed. Scoped ESLint, Prettier, non-incremental type checking and diff checks passed. The combined local Node 24 production build passed with CI placeholders. Hosted CI and release checks remain pending. Prettier passed on recheck. Tested the queue boundary through the production selector and inspected the installed SDK lifecycle. No live worker run.
