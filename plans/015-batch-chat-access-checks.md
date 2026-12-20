# Plan 015 — Check group entitlements once per session request

> Read the whole plan before editing. Run each check in order from the root of ai-teammates. Stop and report any unexpected result. Update only your row in the current section of plans/README.md and the execution record here.

## Status

- DONE · Finding #7 · P2 · performance
- Effort S (hours) · Risk MED · Confidence HIGH
- Depends on no other plan. Apply after 014 to avoid overlapping edits in lib/teammates.ts.
- Planned at commit `0c938e4`, 2026-12-20 (America/Chicago)

## Drift check and Git workflow

Run these first. Compare the excerpts with the current files including uncommitted work. Expect no unexplained changes in scope. Earlier planned edits outside these excerpts and other index rows are fine. Preserve everyone's work. Stop on conflicting edits or changed assumptions.

```sh
git status --short --branch
git diff --stat 0c938e4..HEAD -- services/chats.ts lib/teammates.ts tests/usage.test.ts plans/015-batch-chat-access-checks.md plans/README.md
git diff HEAD -- services/chats.ts lib/teammates.ts tests/usage.test.ts
```

Stay on the current branch. Leave changes uncommitted. No branching, worktrees, stashing, pushes, releases or external issues. Never print credentials, read environment files into output, change a shared service or use a production database.

## Why this matters

Starting a session and renewing a token each await a complete plan check per bot. With an eight-member gifted group and a cached Free Clerk tier, the loop alone reads the active gift eight times. Free accounts also repeat the oldest-bot query. A single request-scoped decision removes redundant database trips without retaining grants across requests.

## Current state and conventions

**`services/chats.ts:169-171,210-212`** Both entry points first verify feature access and ownership.

```ts
  await assertBots(caller)
  const owned = await ownedChat(caller.userId, params.chatId)
  for (const bot of owned.bots) await assertBotAccess(owned.userId, bot.id)
// …
  await assertBots(caller)
  const owned = await ownedChat(caller.userId, chatId)
  for (const bot of owned.bots) await assertBotAccess(owned.userId, bot.id)
```

**`lib/teammates.ts:45-48,58-66`** Preserve the oldest-first order and the ID tiebreaker.

```ts
export async function assertBotAccess(userId: string, botId: string) {
  const plan = await getAccountPlan(userId)
  if (plan.tier === "free") await assertFreeBotAccess(userId, botId)
}
// …
async function assertFreeBotAccess(userId: string, botId: string) {
  const usable = await db
    .select({ id: bots.id })
    .from(bots)
    .where(eq(bots.userId, userId))
    .orderBy(asc(bots.createdAt), asc(bots.id))
    .limit(planLimits.free.bots)
  if (!usable.some((bot) => bot.id === botId))
    throw new Error(FREE_BOT_LIMIT_ERROR)
```

**`lib/usage.ts:95-97,105-107`** Gift status intentionally stays fresh with every plan read.

```ts
  // Only memoize Clerk. Other Railway replicas and Trigger.dev cannot
  // invalidate a process-local gift when a card is claimed or revoked.
  const base = await sharedClerkPlan(userId, now, options).catch(
// …
  if (base.tier === "paid") return base
  const at = Date.now()
  return withGift(base, await activeGift(userId, at), at)
```

**`tests/usage.test.ts:192-205`** Use tied creation timestamps and the cached plan fixture.

```ts
test("a turn enforces the free bot limit on the plan used for its allowance", async () => {
  const { getBotUsage } = await import("../lib/teammates")
  const { FREE_BOT_LIMIT_ERROR } = await import("../lib/billing-policy")
  const userId = "turn-owner"
  await plan(userId, "free")
  await db.insert(schema.bots).values(
    ["a", "b", "c", "d"].map((id) => ({
      id,
      userId,
      name: id,
      job: "test",
      createdAt: new Date(0),
    }))
  )
```

The paid-feature check in `services/caller.ts:12–16` may itself read a gift and must stay intact. Count the member-validation phase independently. `getBotUsage` in `lib/teammates.ts:52–55` already uses a single plan snapshot for a worker check. Keep `FREE_BOT_LIMIT_ERROR` and “Chat not found” behavior unchanged.

## Scope

Only edit the files below, this plan's execution record and your index row. Create only files marked new.

- `services/chats.ts`
- `lib/teammates.ts`
- `tests/usage.test.ts`

Keep out of scope — Changing assertBots, caller.has, getAccountPlan or its cache, gift expiration, authorization for foreign chats, worker metering, group limits or token permissions. Never accept a tier supplied by a caller's client. No schema changes, migrations, new packages or mobile edits.

## Commands and constraints

Use the existing pnpm installation and lockfile. CI runs Node 24. Check tool availability with `pnpm --version` and `node --version`. Do not reinstall dependencies. Read the applicable installed Next.js 16 guide under `node_modules/next/dist/docs/01-app/01-getting-started/` before coding (02-project-structure.md). Use strict TypeScript and match the existing style.
Worker imports must stay independent of Next.js, Clerk's Next integration and Sentry's Next SDK.

Use `node:test` and `node:assert/strict` under tsx. Keep all tests offline. Follow `tests/helpers/test-db.ts:12–35`. Start PGlite in before(), dynamically import the DB and its consumers afterwards and stop the database in after(). No real provider, secrets or environment file.

| Gate | Command | Expected |
|---|---|---|
| Focused | `pnpm exec tsx --test tests/usage.test.ts tests/api-v1-tenancy.test.ts tests/gifts.test.ts` | Exit 0 after implementation |
| Lint | `pnpm exec eslint services/chats.ts lib/teammates.ts tests/usage.test.ts` | Exit 0 |
| Format | `pnpm exec prettier --check services/chats.ts lib/teammates.ts tests/usage.test.ts` | Exit 0 for edited files |
| Typecheck | `pnpm typecheck --incremental false` | Exit 0 |
| Offline suite | `pnpm test` | Exit 0, no failures |
| Build | `pnpm build` | CI only for this scope. Exit 0 with Next and the custom server bundle. Do not start a second server. |

## Steps

### 1. Capture baseline reads

In tests/usage.test.ts seed paid, Free and active-gift users on fresh cached plans using unique IDs. Count the actual application pool queries for gifts and the oldest bot selection during the current assertBotAccess loop. Wrap the PGlite pool query method with node:test mock.method and forward arguments unchanged. Classify statement text without recording parameters. Restore the spy in finally. Keep fixture setup outside the counted interval.

Run `pnpm exec tsx --test tests/usage.test.ts`. Expect eight gift reads for eight eligible gifted members, and one oldest-bot read per eligible Free member. Assert these baseline counts temporarily.

### 2. Replace the member loop at the policy boundary

Introduce assertBotsAccess(userId, botIds) in lib/teammates.ts. Get one fresh getAccountPlan result and return on paid. For Free read the oldest allowed IDs once with the original owner predicate, sort and limit. Require every supplied ID in that set or throw the same error. Keep assertBotAccess as a single-ID wrapper. Extract the Free membership check for getBotUsage so it still uses the usage snapshot without another plan read. Keep missing/empty chat rejection at ownedChat. Switch the test to the production bulk helper and final query counts.

Run `pnpm exec tsx --test tests/usage.test.ts`. Expect one gift read for a gifted group and at most one oldest-bot query for a Free group.

### 3. Use the helper in both entry points

In services/chats.ts replace both per-bot loops with one awaited call using owned.userId and the IDs from owned.bots. Retain assertBots and ownedChat in that order. Remove the unused single-ID import. Test that a revoked gift is respected immediately by a second call. Run the focus set.

Run `pnpm exec tsx --test tests/usage.test.ts tests/api-v1-tenancy.test.ts tests/gifts.test.ts`. Expect exit 0 with all selected tests passing.

## Test plan

One and eight gifted members each require one gift read and zero oldest-bot queries in the bulk helper. Paid Clerk tier needs neither. Two or three eligible Free members require one of each. Reject a fourth or unknown Free ID even when it is last. After revocation, the fourth bot must fail immediately. Retain the existing cross-owner tests for both token and start.

## Done criteria

- [x] All local gates above exit 0, including the focused check. Record the commands, actual counts and any CI-only checks left to run.
- [x] `rg -c 'await assertBotsAccess\(' services/chats.ts` prints 2. Counts for the new bulk check are independent of roster size. The original single-bot tests pass.
- [x] `git diff --check` exits 0 for your changes. Compare `git status --short` with the initial snapshot, including untracked files. Only the permitted paths changed in this task.
- [x] Add evidence under Execution record and set the matching index row to DONE after local checks pass. If blocked, mark BLOCKED with the reason. Track live release separately.

## STOP conditions

Stop if the existing access helper acquires per-bot side effects, if ownership cannot be proved before batching, or if the fixture touches Clerk. Never cache an active gift across requests to meet the count target.

## Maintenance and release

Revisit the bulk decision if member-specific entitlements appear. The measurable claim is fewer reads, without assuming a particular latency gain.

A production release needs a separate Trigger.dev worker deployment alongside Railway. A main push deploys Railway automatically. Report this to the owner and leave release actions for explicit authorization.

## Execution record

Local verification complete on Node 26.3.0. Verified two bulk call sites. Within the access helper, eight gifted members required one gift read instead of eight. Three Free members required one gift read and one oldest-bots query instead of three each. Paid members required neither. Revocation applied on the next request. The separate feature check is unchanged.

- `pnpm exec tsx --test tests/usage.test.ts tests/api-v1-tenancy.test.ts tests/gifts.test.ts` passed (56 tests).
- Scoped ESLint and Prettier checks passed on the changed TypeScript files.
- `pnpm typecheck --incremental false` passed. `pnpm exec tsx --test --test-concurrency=3 tests/*.test.ts tests/*.test.tsx components/landing/bot/*.test.ts` (the pnpm test file set with bounded concurrency) passed (1433 tests, zero failures) in an isolated copy of the cumulative source at this step.
- `git diff --check` passed. The production build remains a CI check. No deployment or live provider verification was performed.
