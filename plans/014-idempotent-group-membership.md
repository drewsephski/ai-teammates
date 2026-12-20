# Plan 014 — Keep group membership unchanged on create retries

> Read the whole plan before editing. Run each check in order from the root of ai-teammates. Stop and report any unexpected result. Update only your row in the current section of plans/README.md and the execution record here.

## Status

- DONE · Finding #5 · P1 · correctness
- Effort S (hours) · Risk LOW · Confidence HIGH
- Depends on no other plan.
- Planned at commit `0c938e4`, 2026-12-20 (America/Chicago)

## Drift check and Git workflow

Run these first. Compare the excerpts with the current files including uncommitted work. Expect no unexplained changes in scope. Earlier planned edits outside these excerpts and other index rows are fine. Preserve everyone's work. Stop on conflicting edits or changed assumptions.

```sh
git status --short --branch
git diff --stat 0c938e4..HEAD -- lib/teammates.ts tests/api-v1-tenancy.test.ts plans/014-idempotent-group-membership.md plans/README.md
git diff HEAD -- lib/teammates.ts tests/api-v1-tenancy.test.ts
```

Stay on the current branch. Leave changes uncommitted. No branching, worktrees, stashing, pushes, releases or external issues. Never print credentials, read environment files into output, change a shared service or use a production database.

## Why this matters

A retried creation currently adds every member from the retry payload even when the group exists. Two valid eight-bot requests with one changed member produced nine members offline. A retry after editing can also restore a bot the owner removed.

## Current state and conventions

**`services/chats.ts:478-490`** The native request ID is scoped to the owner.

```ts
// A client retry with the same requestId returns the chat already made
export async function createGroupChat(
  userId: string,
  values: GroupChatInsert,
  requestId?: string
) {
  const chat = await provisionGroup(
    userId,
    values,
    requestId === undefined
      ? undefined
      : `chat_${teamOperationId(userId, "group-chat", requestId)}`
  )
```

**`lib/teammates.ts:153-174`** The group insert ignores a conflict but the member insert always runs.

```ts
    const owned = await tx
      .select({ id: bots.id })
      .from(bots)
      .where(and(eq(bots.userId, userId), inArray(bots.id, botIds)))
    if (owned.length !== botIds.length) throw new Error("Bot not found")
    await tx
      .insert(chats)
      .values({ id, userId, kind: "group", name: data.name })
      .onConflictDoNothing()
    const row = await tx.query.chats.findFirst({
      where: and(
        eq(chats.id, id),
        eq(chats.userId, userId),
        eq(chats.kind, "group")
      ),
    })
    if (!row) throw new Error("Chat not found")
    await tx
      .insert(chatMembers)
      .values(botIds.map((botId) => ({ chatId: id, botId })))
      .onConflictDoNothing()
    return row
```

**`db/schema.ts:1064-1070`** Enforce the existing two-to-eight distinct bot contract.

```ts
    botIds: z
      .array(z.string().min(1))
      .min(2, "Pick at least two bots.")
      .max(8, "Pick up to eight bots.")
      .refine(
        (ids) => new Set(ids).size === ids.length,
        "Pick different bots."
```

**`tests/api-v1-tenancy.test.ts:364-377`** Match the existing rejects helper and ownership fixtures.

```ts
test("B can't rename, re-staff or delete A's group chat", async () => {
  await rejects(
    chats.updateGroupChat(B, "group_a", {
      name: "Mine now",
      botIds: ["bot_b1", "bot_b2"],
    }),
    /Chat not found/
  )
  // Nor pull A's bots into B's own group
  await rejects(
    chats.updateGroupChat(B, "group_b", {
      name: "B team",
      botIds: ["bot_b1", "bot_a1"],
    }),
```

`app/api/v1/chats/route.ts:20–26` returns a fresh public chat with status 201 on creation and retries. `services/chats.ts:518–545` owns explicit changes. Preserve this response and all owner and paid-tier checks. Follow the fresh accountPlans fixture in `tests/routine-runs.test.ts:107–115` to avoid Clerk.

## Scope

Only edit the files below, this plan's execution record and your index row. Create only files marked new.

- `lib/teammates.ts`
- `services/chats.ts` (only the post-write create and update log calls, added during verification)
- `tests/api-v1-tenancy.test.ts`

Keep out of scope — Changing the request ID format, validation order for foreign bot IDs, status codes, explicit group update behavior, deletion, plan limits or historical overfull groups. No schema changes, migrations, new packages or mobile edits.

## Commands and constraints

Use the existing pnpm installation and lockfile. CI runs Node 24. Check tool availability with `pnpm --version` and `node --version`. Do not reinstall dependencies. Read the applicable installed Next.js 16 guide under `node_modules/next/dist/docs/01-app/01-getting-started/` before coding (02-project-structure.md). Use strict TypeScript and match the existing style.
Worker imports must stay independent of Next.js, Clerk's Next integration and Sentry's Next SDK.

Use `node:test` and `node:assert/strict` under tsx. Keep all tests offline. Follow `tests/helpers/test-db.ts:12–35`. Start PGlite in before(), dynamically import the DB and its consumers afterwards and stop the database in after(). No real provider, secrets or environment file.

| Gate | Command | Expected |
|---|---|---|
| Focused | `pnpm exec tsx --test tests/api-v1-tenancy.test.ts tests/team-tools.test.ts` | Exit 0 after implementation |
| Lint | `pnpm exec eslint lib/teammates.ts services/chats.ts tests/api-v1-tenancy.test.ts` | Exit 0 |
| Format | `pnpm exec prettier --check lib/teammates.ts services/chats.ts tests/api-v1-tenancy.test.ts` | Exit 0 for edited files |
| Typecheck | `pnpm typecheck --incremental false` | Exit 0 |
| Offline suite | `pnpm test` | Exit 0, no failures |
| Build | `pnpm build` | CI only for this scope. Exit 0 with Next and the custom server bundle. Do not start a second server. |

## Steps

### 1. Reproduce a changed retry

In tests/api-v1-tenancy.test.ts add a fresh paid owner, nine bots and two distinct valid lists of eight sharing seven bots. Use createGroupChat twice with one requestId, varying the second name and roster. Read findChat after each. Assert the ID, original name and membership stay identical. Give the test isolated IDs and stable fixtures.

Run `pnpm exec tsx --test tests/api-v1-tenancy.test.ts`. Expect the second read to show nine members before the fix.

### 2. Gate member insertion on winning creation

Keep provisionGroup validation and ownership checks inside their current boundaries. Chain `.returning({ id: chats.id })` on the existing conflict-ignoring insert and capture the first row. Perform the existing owner-and-group-scoped read in either case. Keep Chat not found on a miss. Return the authorized existing row immediately when the insert returned no row. Only the winning creator inserts members, in the same transaction. Preserve ordering and generated IDs for requests without an idempotency key.

Run `pnpm exec tsx --test tests/api-v1-tenancy.test.ts`. Expect all tenancy assertions green and exactly eight original members.

### 3. Protect edits and concurrent retries

Create a smaller group, remove one member and change its name via updateGroupChat, then replay the original create. Assert the edited state and remaining joinedAt values survive. Add concurrent calls with the same request ID, plus foreign IDs, as described below. Run the focused suites.

Run `pnpm exec tsx --test tests/api-v1-tenancy.test.ts tests/team-tools.test.ts`. Expect exit 0 with all selected tests passing.

## Test plan

Test fresh creation, exact replay, changed valid roster, replay after edit, independent owner with same requestId, foreign member rejection and concurrent conflicting valid creates via Promise.all. For concurrent attempts compare the final set against either complete winning input, never a union. Count the group's chatMembers directly. Verify a distinct requestId creates a separate group.

## Done criteria

- [x] All local gates above exit 0, including the focused check. Record the commands, actual counts and any CI-only checks left to run.
- [x] No replay adds or removes members or changes joinedAt or name. One winning group with at most eight unique membership rows remains.
- [x] `git diff --check` exits 0 for your changes. Compare `git status --short` with the initial snapshot, including untracked files. Only the permitted paths changed in this task.
- [x] Add evidence under Execution record and set the matching index row to DONE after local checks pass. If blocked, mark BLOCKED with the reason. Track live release separately.

## STOP conditions

Stop if provisionGroup has acquired an intentional merge caller, if a conflict cannot be distinguished by returning, or if a foreign-ID retry would need to bypass validation. Do not silently truncate or repair existing groups.

## Maintenance and release

Future group edits belong in updateGroupChat. A request ID identifies one creation even if the client later resubmits older fields. Keep the transaction around the parent row and all children.

A production release needs a separate Trigger.dev worker deployment alongside Railway. A main push deploys Railway automatically. Report this to the owner and leave release actions for explicit authorization.

## Execution record

Local verification complete on Node 26.3.0. The failing replay produced nine members. Only the winning creator now inserts members, and later edits and join times survive replay. PGlite exercises overlapping calls on one database connection.

- `pnpm exec tsx --test tests/api-v1-tenancy.test.ts tests/team-tools.test.ts` passed (32 tests).
- Scoped ESLint and Prettier checks passed on the changed TypeScript files.
- `pnpm typecheck --incremental false` passed. `pnpm exec tsx --test --test-concurrency=3 tests/*.test.ts tests/*.test.tsx components/landing/bot/*.test.ts` (the pnpm test file set with bounded concurrency) passed (1432 tests, zero failures) in an isolated copy of the cumulative source at this step.
- `git diff --check` passed. The production build remains a CI check. No deployment or live provider verification was performed.

Verification expanded the scope to two post-write log calls. The Next SDK has no named logger under tsx. An initial test resolver failed typechecking with the installed Node declarations, so it was removed. The service now uses the same optional logger access as session startup. All checks above were repeated after that change.
