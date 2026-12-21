# Plan 027 — Confirm the active turn stopped before trimming a session

> Read the full plan, run the drift check, then work through the gates in order. Record results here and update only row 027 in `plans/README.md` unless the reviewer maintains the index.

## Status

- DONE · Finding #8 · P1 · Privacy · cancellation
- Effort M (about one day) · Change risk MED · Confidence HIGH
- Dependencies — [021](021-verify-session-erasure.md)
- Planned at commit `60b0698`, 2026-12-21 (America/Chicago)

## Drift check and Git workflow

Run first from the root of `ai-teammates`. Compare committed, staged, unstaged and new paths to the excerpts below. Expected changes from earlier work are acceptable only when the required behavior still holds. Verify the required earlier work is present and tested before starting. Preserve other sessions’ edits and existing index entries.

```sh
git status --short --branch
git diff --stat 60b0698..HEAD -- lib/trigger-session-erasure.ts tests/trigger-session-erasure.test.ts docs/data-retention.md plans/027-confirm-stop-before-erasure.md plans/README.md
git diff HEAD -- lib/trigger-session-erasure.ts tests/trigger-session-erasure.test.ts docs/data-retention.md
```

Stay on the current branch. Leave changes uncommitted. No branches, worktrees, stash, pushes, issues, releases, live checks, production database access or shared server restarts. Keep credentials and environment contents out of output.

## Why this matters

A cancellation request can be rejected or stay unconfirmed. Today any client error returns success and ten nonterminal polls fall through. Closing a session while a turn may still write can make output cleanup impossible. Account deletion should surface a retryable failure and orphan cleanup should remain eligible.

## Current state

**`lib/trigger-session-erasure.ts:80–94`** The provider adapter treats all client errors as terminal and silently exhausts its poll budget.

```ts
  stopRun: async (runId) => {
    try {
      await runs.cancel(runId)
    } catch (cause) {
      // Already finished
      if (cause instanceof ApiError && (cause.status ?? 500) < 500) return
      throw cause
    }
    // A cancelled run can still be flushing; give it a moment to stop writing
    for (let attempt = 0; attempt < 10; attempt++) {
      const run = await runs.retrieve(runId)
      if (run.isCompleted) return
      await new Promise((resolve) => setTimeout(resolve, 1000))
    }
  },
```

**`lib/trigger-session-erasure.ts:162–165`** Preserve this ordering even after the verified-marker changes. Locate the open branch by symbol if lines moved.

```ts
  if (session.open) {
    if (session.runId) await steps.stopRun(session.runId)
    await steps.trimOutput(chatId)
  }
```

**`services/account.ts:90–96`** Failures already have a user-facing retry path.

```ts
  eraseChat: async (chatId) => {
    try {
      await eraseChatSession(chatId, "account_deleted")
    } catch (cause) {
      Sentry.captureException(cause)
      throw new Error("Couldn't close your conversations. Try again.")
    }
```

**`tests/trigger-session-erasure.test.ts:14–22`** Inject fake calls and time instead of waiting on a provider.

```ts
function steps(
  state: Awaited<ReturnType<ErasureSteps["retrieve"]>>,
  overrides: Partial<ErasureSteps> = {}
) {
  const calls: string[] = []
  const record =
    (name: string) =>
    async (...args: string[]) =>
      void calls.push([name, ...args].join(":"))
```

**`docs/data-retention.md:78–83`** The open-session constraint is essential.

```text
**Erasure** (`lib/trigger-session-erasure.ts`), before the chat row is deleted:

1. Cancel the running turn, so it can't write again.
2. Trim `.out` to nothing with S2's trim command, which deletes the records
   (eventually consistent, typically within minutes). Trigger.dev allows this
   only while the session is open, so it happens before the close. Our
```

## Scope

Edit only the following paths, plus this plan’s execution record and its index row.

- `lib/trigger-session-erasure.ts`
- `tests/trigger-session-erasure.test.ts`
- `docs/data-retention.md`

**Out of scope** — No changes to transcript verification rules, signing, normal chat Stop, Clerk account lifecycle or SDK version. Do not claim atomicity between remote reads and trim.

## Conventions and tools

Use the existing pnpm 10 workspace and strict TypeScript. Target Node 24. Use installed dependencies without reinstalling. Read `node_modules/next/dist/docs/01-app/01-getting-started/02-project-structure.md` before coding. Review `docs/data-retention.md` for the affected lifecycle.

Use `node:test` and `node:assert/strict` with the existing tsx runner. No environment file, real messages, external providers or spent credits. In database tests start `startTestDatabase()` in before(), then dynamically import the database and services. Stop it in after(). Scope every query by the authenticated owner.

## Commands and expected results

| Purpose | Command | Success |
|---|---|---|
| Toolchain | `pnpm --version && node --version` | Both available |
| Focused | `pnpm exec tsx --test tests/trigger-session-erasure.test.ts tests/api-v1-tenancy.test.ts` | Exit 0 after the fix |
| Lint | `pnpm exec eslint lib/trigger-session-erasure.ts tests/trigger-session-erasure.test.ts` | Exit 0 |
| Format | `pnpm exec prettier --check lib/trigger-session-erasure.ts tests/trigger-session-erasure.test.ts` | All edited TypeScript passes |
| Type check | `pnpm typecheck --incremental false` | Exit 0 |
| Offline suite | `pnpm test` | Zero failures |
| CI build | `pnpm build` | Next.js and custom server bundle both succeed on Node 24 |

Limit formatting to files this plan actually changes. CI builds use placeholder configuration. Report the build separately if it was not run locally. An expected failing regression below is a baseline observation, never a passing final gate.

## Steps

### 1. Extract a bounded cancellation adapter

- In `lib/trigger-session-erasure.ts` isolate stopRun behind typed injected cancel, retrieve and sleep functions. Reuse runs.cancel and runs.retrieve in production.
- Keep ErasureSteps and the verified completion semantics intact. In `tests/trigger-session-erasure.test.ts` use fake responses and zero-time waits to reproduce a rejected cancel and a never-finished run.
- Assert that trim, snapshot clearing, close and final marker have zero calls in both cases.

**Verify** — `pnpm exec tsx --test tests/trigger-session-erasure.test.ts`

The previous behavior fails the rejection or exhaustion assertions. Trigger.dev is never contacted.

### 2. Require a terminal observation

- Treat successful cancellation as a request. Poll for a confirmed terminal result using the installed SDK’s completion field. A documented already-finished conflict may be resolved by reading the terminal state.
- Reject permission, throttling, unknown, ambiguous absence, transport and server errors unless the session itself is authoritatively absent.
- Use a bounded number of attempts and a total deadline, avoid a final redundant sleep and throw a sanitized error on exhaustion. Do not retry cancellation in a tight loop.

**Verify** — `pnpm exec tsx --test tests/trigger-session-erasure.test.ts`

Immediate and delayed terminal responses permit cleanup exactly once. 401, 403, 429, ambiguous 404, 5xx, timeouts and nonterminal exhaustion leave cleanup untouched.

### 3. Test retries through the erasure coordinator

- Before trimming a previously active session re-read its state. If the active run changed or became unconfirmable, leave it eligible for retry.
- Handle genuine absence and already-closed sessions without attempting an impossible trim.
- Confirm the retry observes current state, respects verified completion, and propagates failures through strict deletion or sweep accounting as appropriate.
- Update `docs/data-retention.md` with this bounded guarantee.

**Verify** — `pnpm exec tsx --test tests/trigger-session-erasure.test.ts tests/api-v1-tenancy.test.ts`

All pass, including run replacement, failed then successful retry and no duplicate finalization.

## Test plan

- Use the injected adapter in the coordinator tests so the real production branching runs. Cover pending, completed, cancelled, failed, provider errors and an idle session. Assert lookup counts and ordering.
- Cover a stopped run ID still present on the session, a different active run and provider disappearance. No real sleep or live Trigger credentials.

## Done criteria

- [x] `pnpm exec tsx --test tests/trigger-session-erasure.test.ts tests/api-v1-tenancy.test.ts` exits 0 with the new assertions active.
- [x] Scoped ESLint and Prettier checks above exit 0.
- [x] `pnpm typecheck --incremental false` and `pnpm test` exit 0. Record totals and any separate CI build result.
- [x] `git diff --check -- lib/trigger-session-erasure.ts tests/trigger-session-erasure.test.ts docs/data-retention.md` exits 0. Compare `git status --short` with the initial inventory to verify all new edits are in scope.
- [x] Record verification below, then mark row 027 DONE in `plans/README.md`. Keep release status separate.

## STOP conditions

Stop if the pinned SDK cannot reliably distinguish a terminal run, lacks a usable bounded read, or the provider contract makes an observed run replacement indistinguishable from safe cleanup.

Stop and report conflicting drift, a failed gate that persists after a reasonable correction, or a required edit beyond scope. Record the failing command and the smallest unresolved decision. Never discard another session’s work.

## Maintenance and release

Keep cancellation evidence independent from transcript verification. A terminal turn does not prove a transcript was erased.

Railway and Trigger.dev. Monitor retry counts after a separately approved release.

## Execution record

Verified locally on main at `60b0698` plus the uncommitted queue. 43 focused tests and 1467 full-suite tests passed. Scoped ESLint, Prettier, non-incremental type checking and diff checks passed. The combined local Node 24 production build passed with CI placeholders. Hosted CI and release checks remain pending. Cancellation and timeout tests used an injected adapter. The SDK exposes no abort signal for these calls, so a timed-out SDK request can finish independently without advancing cleanup.
