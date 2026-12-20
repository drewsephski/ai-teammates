# Plan 009 — Recheck Anthropic permission for each new operation

> Read the whole plan before editing. Run each check in order from the root of ai-teammates. Stop and report any unexpected result. Update only your row in the current section of plans/README.md and the execution record here.

## Status

- DONE · Finding #1 · P1 · privacy
- Effort S (hours) · Risk MED · Confidence HIGH
- Depends on no other plan.
- Planned at commit `0c938e4`, 2026-12-20 (America/Chicago)

## Drift check and Git workflow

Run these first. Compare the excerpts with the current files including uncommitted work. Expect no unexplained changes in scope. Earlier planned edits outside these excerpts and other index rows are fine. Preserve everyone's work. Stop on conflicting edits or changed assumptions.

```sh
git status --short --branch
git diff --stat 0c938e4..HEAD -- lib/ai-consent.ts lib/ai-consent-store.ts tests/ai-consent.test.ts plans/009-fresh-anthropic-consent.md plans/README.md
git diff HEAD -- lib/ai-consent.ts lib/ai-consent-store.ts tests/ai-consent.test.ts
```

Stay on the current branch. Leave changes uncommitted. No branching, worktrees, stashing, pushes, releases or external issues. Never print credentials, read environment files into output, change a shared service or use a production database.

## Why this matters

A person can withdraw Anthropic permission on the web while a worker still has an affirmative answer for up to 30 seconds. An older read can also overwrite the local withdrawal. Both cases reproduced with isolated caches and deferred reads. Remove this application-level window for newly started operations. This does not cancel requests already in flight or guarantee Clerk replication time.

## Current state and conventions

**`lib/ai-consent.ts:29-31,42-50`** The decision threshold is separate from the per-process cache.

```ts
export function allowsAnthropic(version: number | null | undefined) {
  return typeof version === "number" && version >= ANTHROPIC_CONSENT_VERSION
}
// …
    async get(userId: string) {
      const entry = entries.get(userId)
      if (entry && now() - entry.at < ttlMs) return entry.version
      const version = await read(userId)
      entries.set(userId, { version, at: now() })
      return version
    },
    set(userId: string, version: number | null) {
      entries.set(userId, { version, at: now() })
```

**`lib/ai-consent-store.ts:14-16,21-25,38-41`** Each process owns its own cache. A write updates just one.

```ts
const cache = createConsentCache(async (userId) =>
  consentVersionOf((await clerk.users.getUser(userId)).privateMetadata)
)
// …
export async function anthropicAllowed(userId: string) {
  if (!process.env.ANTHROPIC_API_KEY?.trim()) return false
  try {
    return allowsAnthropic(await cache.get(userId))
  } catch (error) {
// …
  await clerk.users.updateUserMetadata(userId, {
    privateMetadata: { [AI_CONSENT_METADATA_KEY]: version },
  })
  cache.set(userId, version)
```

**`trigger/chat.ts:1298-1301`** A chat resolves permission in its initial parallel checks.

```ts
        isChatGPTSelected(row.userId),
        chatPreferences(row.userId, chatId),
        anthropicAllowed(row.userId),
        "executeAppTool" in tools ? ownerEmailAddresses(row.userId) : [],
```

**`services/for-you.ts:384-386`** A scan makes an independent decision.

```ts
  // Connected-app records go to Anthropic only with the account's v3 permission
  const model = followUpModel({ anthropic: await anthropicAllowed(userId) })
  const runtime = createReadOnlyRuntime(userId, accounts)
```

**`tests/ai-consent.test.ts:72-76`** The current test exercises only a local write.

```ts
  // A save is seen at once in this process, a withdrawal included
  cache.set("user_a", null)
  assert.equal(await cache.get("user_a"), null)
  assert.equal(calls, 3)
})
```

Keep `anthropicAllowed(userId)` and `saveAIConsentVersion(userId, version)` as the server entry points. `components/anthropic-permission.tsx:44–48` promises routing through Neon without permission. The browser-safe policy requires version 3 or later. Use the existing no-key and unreadable-provider tests in `tests/ai-consent.test.ts:78–101` for error handling.

## Scope

Only edit the files below, this plan's execution record and your index row. Create only files marked new.

- `lib/ai-consent.ts`
- `lib/ai-consent-store.ts`
- `tests/ai-consent.test.ts`

Keep out of scope — Clerk metadata shape, consent version, user-facing text, mobile payloads, ChatGPT funding, provider fallback and model selection. Keep one decision per turn or scan. No schema changes, migrations, new packages or mobile edits.

## Commands and constraints

Use the existing pnpm installation and lockfile. CI runs Node 24. Check tool availability with `pnpm --version` and `node --version`. Do not reinstall dependencies. Read the applicable installed Next.js 16 guide under `node_modules/next/dist/docs/01-app/01-getting-started/` before coding (02-project-structure.md). Use strict TypeScript and match the existing style.
Worker imports must stay independent of Next.js, Clerk's Next integration and Sentry's Next SDK.

Use `node:test` and `node:assert/strict` under tsx. Keep all tests offline. Use injected fakes and restore mocks after each test.

| Gate | Command | Expected |
|---|---|---|
| Focused | `pnpm exec tsx --test tests/ai-consent.test.ts tests/model-fallback.test.ts` | Exit 0 after implementation |
| Lint | `pnpm exec eslint lib/ai-consent.ts lib/ai-consent-store.ts tests/ai-consent.test.ts` | Exit 0 |
| Format | `pnpm exec prettier --check lib/ai-consent.ts lib/ai-consent-store.ts tests/ai-consent.test.ts` | Exit 0 for edited files |
| Typecheck | `pnpm typecheck --incremental false` | Exit 0 |
| Offline suite | `pnpm test` | Exit 0, no failures |
| Build | `pnpm build` | CI only for this scope. Exit 0 with Next and the custom server bundle. Do not start a second server. |

## Steps

### 1. Characterize the two stale decisions

In `tests/ai-consent.test.ts`, add temporary regression cases using two createConsentCache instances backed by one variable and a separate delayed Promise.withResolvers read. Prime version 3, clear the source and set the writer to null. For the race, start a read before clearing and resolve it with 3 afterwards. In both cases assert the NEXT read disallows Anthropic.

Run `pnpm exec tsx --test tests/ai-consent.test.ts`. Expect the two new assertions to fail with stale version 3. Confirm the existing tests still pass.

### 2. Remove cross-operation reuse

Delete createConsentCache and its imports. In `lib/ai-consent-store.ts` keep the key guard, then await a fresh `clerk.users.getUser(userId)` inside the existing try block, decode privateMetadata via consentVersionOf and use allowsAnthropic. Keep the generic warning and false on error. Remove the cache write after updateUserMetadata. Use a narrow injected read function for tests if needed, defaulting to Clerk. Never accept that dependency or the user ID from client data. Replace the cache TTL test and temporary cases with the equivalent provider-backed tests in the matrix.

Run `rg -n 'createConsentCache|cache\.(get|set)\(' lib/ai-consent.ts lib/ai-consent-store.ts tests/ai-consent.test.ts`. Expect no matches and exit 1.

### 3. Verify the routing boundary

Use a fake user reader with a read counter. Confirm that callers still share a decision within a single turn and start a fresh read for the next operation. Keep the gateway-only path available even when the provider read fails. Run both suites.

Run `pnpm exec tsx --test tests/ai-consent.test.ts tests/model-fallback.test.ts`. Expect exit 0 with all selected tests passing.

## Test plan

Use the recording fake for a grant → withdrawal → regrant sequence (true, false, true with three reads). Hold the old version-3 read open, complete a new denied read, resolve the old one and prove the next call stays false. Exercise two independent readers, unrelated users, v1/v2, malformed metadata, missing key (zero reads), rejected read then successful retry. Restore process state in finally and use no real keys.

## Done criteria

- [x] All local gates above exit 0, including the focused check. Record the commands, actual counts and any CI-only checks left to run.
- [x] The two stale-read scenarios pass against the production decision function. The search in step 2 stays empty.
- [x] `git diff --check` exits 0 for your changes. Compare `git status --short` with the initial snapshot, including untracked files. Only the permitted paths changed in this task.
- [x] Add evidence under Execution record and set the matching index row to DONE after local checks pass. If blocked, mark BLOCKED with the reason. Track live release separately.

## STOP conditions

Stop if any caller still requires cache mutation, if the worker reads consent per model step, or if withdrawing permission does not clear the stored version. Do not introduce an unverified shared cache or broaden consent.

## Maintenance and release

Watch Clerk call counts and start latency after an authorized release. Keep fresh reads parallel with existing checks. A later optimization must prove a completed withdrawal cannot be undone by an earlier read.

A production release needs a separate Trigger.dev worker deployment alongside Railway. A main push deploys Railway automatically. Report this to the owner and leave release actions for explicit authorization.

## Execution record

Local verification complete on Node 24.24.0. Two stale-consent assertions failed before the fix. Fresh per-operation reads passed both cases and the obsolete cache search returned no matches.

- `pnpm exec tsx --test tests/ai-consent.test.ts tests/model-fallback.test.ts` passed (20 tests).
- Scoped ESLint and Prettier checks passed on the changed TypeScript files.
- `pnpm typecheck --incremental false` passed. `pnpm test` passed (1409 tests, zero failures) in an isolated copy of the cumulative source at this step.
- `git diff --check` passed. The production build remains a CI check. No deployment or live provider verification was performed.
