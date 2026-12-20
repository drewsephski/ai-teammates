# Plan 018 — Recover the gift routine brief when a chat opens first

> Read the whole plan before editing. Run each check in order from the root of ai-teammates. Stop and report any unexpected result. Update only your row in the current section of plans/README.md and the execution record here.

## Status

- DONE · Finding #10 · P2 · correctness
- Effort M (about a day) · Risk MED · Confidence HIGH
- Depends on no other plan. Apply after 015 and 017 in the requested order. Preserve their entitlement checks and expired-series behavior.
- Planned at commit `0c938e4`, 2026-12-20 (America/Chicago)

## Drift check and Git workflow

Run these first. Compare the excerpts with the current files including uncommitted work. Expect no unexplained changes in scope. Earlier planned edits outside these excerpts and other index rows are fine. Preserve everyone's work. Stop on conflicting edits or changed assumptions.

```sh
git status --short --branch
git diff --stat 0c938e4..HEAD -- services/chats.ts services/gifts.ts tests/gifts.test.ts tests/api-v1-tenancy.test.ts plans/018-recover-gift-greeting.md plans/README.md
git diff HEAD -- services/chats.ts services/gifts.ts tests/gifts.test.ts tests/api-v1-tenancy.test.ts
```

Stay on the current branch. Leave changes uncommitted. No branching, worktrees, stashing, pushes, releases or external issues. Never print credentials, read environment files into output, change a shared service or use a production database.

## Why this matters

The gift claim stores the routine but sends its opening message only after responding. If the recipient opens chat first, or deferred dispatch fails before append, the fallback uses a generic template. Both paths use the same once-only message ID. A generic greeting can therefore permanently omit whether the gift routine is running or paused.

## Current state and conventions

**`services/gifts.ts:393-400,405-414,422-429`** The bot and direct chat share an operation suffix. Only a created gift routine has this derived ID.

```ts
    for (const [index, starter] of current.starterBots.entries()) {
      const id = starterId(userId, current.id, index)
      const chatId = `chat_${id}`
      const bot = await insertTeammate(
        tx,
        userId,
        botInsertSchema.parse(starter),
        { botId: `bot_${id}`, chatId },
// …
      const routine = upcoming[index] ? starter.routine : undefined
      if (routine && choice) {
        const { timezone, enabled } = choice
        await tx.insert(routines).values({
          ...routine,
          id: teamOperationId(userId, "gift-routine", id),
          userId,
          botId: bot.id,
          chatId,
          timezone,
// …
        brief:
          routine && choice
            ? {
                title: routine.title,
                schedule: describeSchedule(routine.schedule, choice.timezone),
                enabled: choice.enabled,
              }
            : starter.brief,
```

**`services/chats.ts:188-194`** The no-preview opening path reconstructs only template prompts.

```ts
    const session = await startBotSetupSession(
      owned.id,
      owned.bots[0],
      owned.bots[0].setupComplete ? undefined : await firstName?.(),
      startingBriefForBot(owned.bots[0])
    )
    return { publicAccessToken: session.publicAccessToken }
```

**`lib/bot-setup-session.ts:18-25`** Preserve the once-only message and sealed dispatch.

```ts
  const sent = await postChatMessage(
    chatId,
    {
      id: botSetupMessageId(bot.id),
      text: botOpeningPrompt(bot, firstName, brief),
    },
    { once: true }
  )
```

**`tests/gifts.test.ts:608-615,621-627`** Use the existing deferred callback queue and fake greeting.

```ts
    afterResponse: (work: () => Promise<void>) => queue.push(work),
    greet: async (
      ...args: Parameters<
        typeof import("../lib/bot-setup-session").startBotSetupSession
      >
    ) => {
      openings.push(args[3])
      return { publicAccessToken: "test" }
// …
  assert.ok(results.every((result) => result.ok))
  await Promise.all(queue.map((run) => run()))
  assert.deepEqual(openings[0], {
    title: weekly.title,
    schedule: "Sat at 9am",
    enabled: true,
  })
```

Use `OpeningBrief` in lib/bot-opening.ts:4–10. Its object form renders enabled versus paused messaging without executing the routine. `services/gifts.ts:171–203` demonstrates checking both owner and direct membership. `db/schema.ts:727–742` stores the bot, chat, title, schedule, zone and enabled flag. Ordinary templates and quick setup have different opening paths.

## Scope

Only edit the files below, this plan's execution record and your index row. Create only files marked new.

- `services/chats.ts`
- `services/gifts.ts`
- `tests/gifts.test.ts`
- `tests/api-v1-tenancy.test.ts`

Keep out of scope — New persistent greeting state, reconstructing sender notes or unrelated template briefs, changing prompt text, retry IDs, session creation, transport or routine scheduling. Do not send any real greeting or introduce a second append path. No schema changes, migrations, new packages or mobile edits.

## Commands and constraints

Use the existing pnpm installation and lockfile. CI runs Node 24. Check tool availability with `pnpm --version` and `node --version`. Do not reinstall dependencies. Read the applicable installed Next.js 16 guide under `node_modules/next/dist/docs/01-app/01-getting-started/` before coding (07-mutating-data.md). Use strict TypeScript and match the existing style.
Read `docs/autonomy.md` before changing routine, approval or activity behavior.

Use `node:test` and `node:assert/strict` under tsx. Keep all tests offline. Follow `tests/helpers/test-db.ts:12–35`. Start PGlite in before(), dynamically import the DB and its consumers afterwards and stop the database in after(). No real provider, secrets or environment file.

| Gate | Command | Expected |
|---|---|---|
| Focused | `pnpm exec tsx --test tests/gifts.test.ts tests/api-v1-tenancy.test.ts tests/bot-opening.test.ts tests/bot-templates.test.ts tests/chat-dispatch.test.ts` | Exit 0 after implementation |
| Lint | `pnpm exec eslint services/chats.ts services/gifts.ts tests/gifts.test.ts tests/api-v1-tenancy.test.ts` | Exit 0 |
| Format | `pnpm exec prettier --check services/chats.ts services/gifts.ts tests/gifts.test.ts tests/api-v1-tenancy.test.ts` | Exit 0 for edited files |
| Typecheck | `pnpm typecheck --incremental false` | Exit 0 |
| Offline suite | `pnpm test` | Exit 0, no failures |
| Build | `pnpm build` | CI only for this scope. Exit 0 with Next and the custom server bundle. Do not start a second server. |

## Steps

### 1. Characterize the race offline

In services/chats.ts add an optional final service-only dependency object to startChatSession with a typed greet callback defaulting to startBotSetupSession. Keep callers unchanged and never spread request fields into dependencies. In tests/gifts.test.ts claim with a held afterResponse queue, seed a fresh eligible account plan and open the returned chat through the real service using a synthetic caller and recording greet. Then drain the queue. Compare the fourth argument received by the two callbacks for both enabled and paused claims.

Run `pnpm exec tsx --test tests/gifts.test.ts`. Expect a missing object brief on immediate open before the fix. No provider traffic.

### 2. Resolve only the matching gift routine

Factor a common brief projection in services/gifts.ts using describeSchedule(schedule, timezone), title and enabled. Use it for deferred claim. Add a server-only service helper with userId first, followed by botId and chatId from the already authorized direct chat. Require the generated bot_ and chat_ pair with the identical nonempty suffix. Derive teamOperationId(userId, 'gift-routine', suffix) exactly as claimGift does. Select only the title, schedule, timezone and enabled fields from a routine matching all four of owner, derived ID, bot and chat. Return undefined for no matching gift routine, never substitute the latest arbitrary routine. Omit completed finite schedules with no future slot using the existing schedule policy. Do not mistake a paused nextRunAt of null for expiry. Add the cross-account and mismatched-ID cases in tests/api-v1-tenancy.test.ts.

Run `pnpm exec tsx --test tests/api-v1-tenancy.test.ts`. Expect no routine details for foreign or mismatched tuples. Existing tenancy checks stay green.

### 3. Use the projection at fallback startup

In startChatSession leave the authorized quick-setup return first. Only on a setup-complete direct chat with no preview, ask the helper for a gift brief, then use startingBriefForBot if absent. Keep firstName handling for unfinished setup and the ordinary session flow. Do not swallow database failures as an empty brief. Keep the original dispatch message ID and once flag. Verify delayed, immediate and failed-before-append openings with the tests below.

Run `pnpm exec tsx --test tests/gifts.test.ts tests/api-v1-tenancy.test.ts tests/bot-opening.test.ts tests/bot-templates.test.ts tests/chat-dispatch.test.ts`. Expect exit 0 with all selected tests passing.

## Test plan

For each enabled state compare both brief objects and the resulting botOpeningPrompt. Simulate the deferred fake throwing before acceptance, then reopen. Check one logical ID using botSetupMessageId and retain the existing dispatch deduplication tests. Add a non-gift routine on the same chat, paused state, expired series, deleted original, unrelated bot pair, and an edited routine whose current title must win. Confirm the already-claimed replay queues no new callback. Do not assert two callback attempts imply two appends.

## Done criteria

- [x] All local gates above exit 0, including the focused check. Record the commands, actual counts and any CI-only checks left to run.
- [x] Enabled and paused starts yield the same structured brief from either startup path when the routine has not changed. Deleted, expired, mismatched and foreign rows never produce a scheduled greeting.
- [x] `git diff --check` exits 0 for your changes. Compare `git status --short` with the initial snapshot, including untracked files. Only the permitted paths changed in this task.
- [x] Add evidence under Execution record and set the matching index row to DONE after local checks pass. If blocked, mark BLOCKED with the reason. Track live release separately.

## STOP conditions

Stop if the ID relationship has changed, if a circular services import appears, if a caller can supply the test dependency, or if recovery requires a second message ID. Do not guess provenance from a title, job or avatar.

## Maintenance and release

Keep projection and ID derivation together when changing gift issuance. The fix targets routine-bearing gifts. Preserving arbitrary non-routine notes would require its own product decision.

This change is served by Railway. A main push releases it automatically. No worker change is intended. Report any newly discovered worker dependency before release.

## Execution record

Local verification complete on Node 26.3.0. Immediate opening lost the routine brief in both enabled and paused fixtures before the change. Both startup paths now yield the same brief, prompt and message ID. All 28 tenancy tests passed. Edited, deleted, expired, mismatched and unrelated routine cases and a failed dispatch before acceptance passed offline.

- `pnpm exec tsx --test --test-concurrency=2 tests/gifts.test.ts tests/api-v1-tenancy.test.ts tests/bot-opening.test.ts tests/bot-templates.test.ts tests/chat-dispatch.test.ts` passed (66 tests).
- Scoped ESLint and Prettier checks passed on the changed TypeScript files.
- `pnpm typecheck --incremental false` passed. `pnpm exec tsx --test --test-concurrency=3 tests/*.test.ts tests/*.test.tsx components/landing/bot/*.test.ts` (the pnpm test file set with bounded concurrency) passed (1448 tests, zero failures) in an isolated copy of the cumulative source at this step.
- `git diff --check` passed. The production build remains a CI check. No deployment or live provider verification was performed.
