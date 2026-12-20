# Plan 016 — Load only the data needed for workspace activity

> Read the whole plan before editing. Run each check in order from the root of ai-teammates. Stop and report any unexpected result. Update only your row in the current section of plans/README.md and the execution record here.

## Status

- DONE · Finding #8 · P2 · performance
- Effort M (about a day) · Risk LOW · Confidence HIGH
- Depends on no other plan.
- Planned at commit `0c938e4`, 2026-12-20 (America/Chicago)

## Drift check and Git workflow

Run these first. Compare the excerpts with the current files including uncommitted work. Expect no unexplained changes in scope. Earlier planned edits outside these excerpts and other index rows are fine. Preserve everyone's work. Stop on conflicting edits or changed assumptions.

```sh
git status --short --branch
git diff --stat 0c938e4..HEAD -- services/workspace.ts tests/workspace-service.test.ts plans/016-trim-workspace-polling.md plans/README.md
git diff HEAD -- services/workspace.ts tests/workspace-service.test.ts
```

Stay on the current branch. Leave changes uncommitted. No branching, worktrees, stashing, pushes, releases or external issues. Never print credentials, read environment files into output, change a shared service or use a production database.

## Why this matters

Each visible workspace polls every ten seconds. It loads full bots twice, including instructions through every chat membership, then scans the chat list per bot. Large teams and long chat histories amplify this cost. Keep the existing web and native output while reducing the database result and making the mapping linear.

## Current state and conventions

**`components/workspace-refresh.tsx:15-19,28-30`** Retain visible-only, non-overlapping polling.

```tsx
      if (!active || inFlight || document.visibilityState !== "visible") return
      inFlight = true
      request = new AbortController()
      const timeout = setTimeout(() => request?.abort(), 8_000)
      try {
// …
    void check()
    const timer = setInterval(check, 10_000)
    document.addEventListener("visibilitychange", check)
```

**`services/workspace.ts:17-23,55-60`** Current data requirements and latest-direct lookup.

```ts
  const [bots, chats] = await Promise.all([listBots(userId), listChats(userId)])
  if (!bots.length) return []
  const activityChats = chats.map((chat) => ({
    id: chat.id,
    kind: chat.kind,
    botIds: chat.bots.map((bot) => bot.id),
  }))
// …
    chatId:
      chats.find(
        (chat) =>
          chat.kind === "direct" &&
          chat.bots.some((member) => member.id === bot.id)
      )?.id ?? null,
```

**`services/chats.ts:74-83`** The general list loads complete bot rows.

```ts
  const rows = await db.query.chats.findMany({
    where: eq(chats.userId, userId),
    orderBy: desc(chats.lastMessageAt),
    with: {
      // Group members join together, so the bot ID settles the order
      members: {
        orderBy: [asc(chatMembers.joinedAt), asc(chatMembers.botId)],
        with: { bot: true },
      },
    },
```

**`lib/workspace-activity.ts:2-12`** This is the response contract and minimal input for run attribution.

```ts
export type WorkspaceBot = {
  id: string
  name: string
  job: string
  avatar: string
  chatId: string | null
  activity: BotActivity
}

type ActivityChat = { id: string; kind: "direct" | "group"; botIds: string[] }
type ActivityRun = { tags: string[]; status: string; metadata?: unknown }
```

**`tests/workspace-activity.test.ts:10-15`** The existing fake run shape includes both direct and group chats.

```ts
test("workspace activity comes only from active runs in owned chats", () => {
  const result = botActivityFromRuns(chats, [
    { tags: ["chat:direct"], status: "QUEUED" },
    { tags: ["chat:group"], status: "EXECUTING", metadata: { botId: "quill" } },
    {
      tags: ["chat:foreign"],
```

Follow the Drizzle select/join style of `services/gifts.ts:186–199` with owner predicates. `services/bots.ts:32–36` orders bots by ascending createdAt. `DESIGN.md:295` says “Existing teammates, including claimed gift bots, link directly to their chats.” Retain that behavior and `activity: false` for the first server render.

## Scope

Only edit the files below, this plan's execution record and your index row. Create only files marked new.

- `services/workspace.ts`
- `tests/workspace-service.test.ts` (new)

Keep out of scope — Other services' listChats/listBots consumers, sidebar data, the API and WorkspaceBot types, poll frequency, Trigger filtering/pagination, run ranking, caching and new indexes. Do not change where Running cards navigate. No schema changes, migrations, new packages or mobile edits.

## Commands and constraints

Use the existing pnpm installation and lockfile. CI runs Node 24. Check tool availability with `pnpm --version` and `node --version`. Do not reinstall dependencies. Read the applicable installed Next.js 16 guide under `node_modules/next/dist/docs/01-app/01-getting-started/` before coding (06-fetching-data.md). Use strict TypeScript and match the existing style.
Read `docs/autonomy.md` before changing routine, approval or activity behavior.

Use `node:test` and `node:assert/strict` under tsx. Keep all tests offline. Follow `tests/helpers/test-db.ts:12–35`. Start PGlite in before(), dynamically import the DB and its consumers afterwards and stop the database in after(). No real provider, secrets or environment file.

| Gate | Command | Expected |
|---|---|---|
| Focused | `pnpm exec tsx --test tests/workspace-service.test.ts tests/workspace-activity.test.ts tests/workspace-bots.test.tsx tests/workspace-refresh.test.tsx tests/bot-creation.test.ts tests/api-v1-parity.test.ts` | Exit 0 after implementation |
| Lint | `pnpm exec eslint services/workspace.ts tests/workspace-service.test.ts` | Exit 0 |
| Format | `pnpm exec prettier --check services/workspace.ts tests/workspace-service.test.ts` | Exit 0 for edited files |
| Typecheck | `pnpm typecheck --incremental false` | Exit 0 |
| Offline suite | `pnpm test` | Exit 0, no failures |
| Build | `pnpm build` | CI only for this scope. Exit 0 with Next and the custom server bundle. Do not start a second server. |

## Steps

### 1. Define service parity

Create tests/workspace-service.test.ts using tests/bot-creation.test.ts:100–110 as the disabled-activity pattern. Seed two owners, bots with and without setup, multiple direct chats ordered by lastMessageAt and a newer group. Exercise listWorkspaceBots with activity false and assert the entire object shape, order, selected direct chat and no foreign results. Give the bot instructions a distinct long sentinel value which must stay off the wire.

Run `pnpm exec tsx --test tests/workspace-service.test.ts`. Expect the original service to pass parity cases without network calls.

### 2. Project two narrow owner-scoped reads

In services/workspace.ts replace listBots and listChats with two local queries executed in Promise.all. For bots select id, name, job, avatar, setupComplete ordered by createdAt ascending. For memberships select chat ID, kind and bot ID via an inner join on chats and chatMembers. Enforce owner constraints for chats and member bots, using a join or the owned bot set before grouping. Order by lastMessageAt descending and preserve joinedAt and botId ordering within a chat. Add a stable chat-ID tie breaker for equal chat timestamps. Keep chats with no surviving members out. Do not fetch instructions, transcript, previews or sandbox IDs. Record SQL column names via a scoped test spy, without logging parameters.

Run `pnpm exec tsx --test tests/workspace-service.test.ts`. Expect exactly two application SELECTs for a populated activity-disabled fixture, with explicit narrow projections.

### 3. Index chats in one pass

Build a map keyed by chat ID with its kind and ordered botIds. While traversing rows, store the first direct chat for each owned bot in a second map. Use that map when returning WorkspaceBot[]. Feed the existing botActivityFromRuns function the grouped values and send one tag per owned chat to runs.list. Preserve no-bots behavior, the setup/unknown/ready precedence, pagination and the failure fallback. Avoid a per-bot chat scan. Keep the provider consumer local and inject a small run reader through the internal service options for offline tests if needed.

Run `rg -n 'listChats\(|listBots\(|chats\.find\(' services/workspace.ts`. Expect no matches and exit 1.

### 4. Verify scale and status

Test active, queued and failed provider responses with a fake reader. Grow the fixture to 50 bots and multiple chats per bot. Compare SQL shape, counts, outgoing tags and return values. Run the focused suites.

Run `pnpm exec tsx --test tests/workspace-service.test.ts tests/workspace-activity.test.ts tests/workspace-bots.test.tsx tests/workspace-refresh.test.tsx tests/bot-creation.test.ts tests/api-v1-parity.test.ts`. Expect exit 0 with all selected tests passing.

## Test plan

Check empty account, missing direct chat (null), group as newest chat, two direct chats, ties, foreign owner, setup state, working outranking queued, unknown on failure, and disabled activity making zero provider calls. A spy on the PGlite pool should see two reads for both one and fifty bots, no SELECT * or large content columns. Assert the projection because unchanged query count alone proves little. Avoid timing thresholds.

## Done criteria

- [x] All local gates above exit 0, including the focused check. Record the commands, actual counts and any CI-only checks left to run.
- [x] Both fixture sizes pass the projection assertions. The repeated find loop is absent and the original activity and API parity suites pass.
- [x] `git diff --check` exits 0 for your changes. Compare `git status --short` with the initial snapshot, including untracked files. Only the permitted paths changed in this task.
- [x] Add evidence under Execution record and set the matching index row to DONE after local checks pass. If blocked, mark BLOCKED with the reason. Track live release separately.

## STOP conditions

Stop if a consumer depends on order beyond the documented sort, a direct chat can have ambiguous ownership, or the new query needs a public response change. Do not add a cross-user cache or change polling as a workaround.

## Maintenance and release

The workload still grows with the number of memberships. Treat any future run-tag batching as separate work requiring measured provider limits.

This change is served by Railway. A main push releases it automatically. No worker change is intended. Report any newly discovered worker dependency before release.

## Execution record

Local verification complete on Node 26.3.0. The previous full-row reads failed both projection tests. One and fifty bots now each require two narrow queries. Activity tags, ties, failure fallback and cross-owner cases passed. The service uses @sentry/node like other server services so exception reporting also works under tsx. No live latency measurement was made.

- `pnpm exec tsx --test tests/workspace-service.test.ts tests/workspace-activity.test.ts tests/workspace-bots.test.tsx tests/workspace-refresh.test.tsx tests/bot-creation.test.ts tests/api-v1-parity.test.ts` passed (17 tests).
- Scoped ESLint and Prettier checks passed on the changed TypeScript files.
- `pnpm typecheck --incremental false` passed. `pnpm exec tsx --test --test-concurrency=3 tests/*.test.ts tests/*.test.tsx components/landing/bot/*.test.ts` (the pnpm test file set with bounded concurrency) passed (1438 tests, zero failures) in an isolated copy of the cumulative source at this step.
- `git diff --check` passed. The production build remains a CI check. No deployment or live provider verification was performed.
