# Plan 021 — Require transcript verification before marking erasure complete

> Read the full plan, run the drift check, then work through the gates in order. Record results here and update only row 021 in `plans/README.md` unless the reviewer maintains the index.

## Status

- DONE · Finding #2 · P1 · Privacy · recovery
- Effort M (about one day) · Change risk MED · Confidence HIGH
- Dependencies — None
- Planned at commit `60b0698`, 2026-12-21 (America/Chicago)

## Drift check and Git workflow

Run first from the root of `ai-teammates`. Compare committed, staged, unstaged and new paths to the excerpts below. Expected changes from earlier work are acceptable only when the required behavior still holds. Preserve other sessions’ edits and existing index entries.

```sh
git status --short --branch
git diff --stat 60b0698..HEAD -- lib/trigger-session-erasure.ts trigger/erase-orphan-sessions.ts tests/trigger-session-erasure.test.ts docs/data-retention.md scripts/verify-trigger-erasure.ts plans/021-verify-session-erasure.md plans/README.md
git diff HEAD -- lib/trigger-session-erasure.ts trigger/erase-orphan-sessions.ts tests/trigger-session-erasure.test.ts docs/data-retention.md scripts/verify-trigger-erasure.ts
```

Stay on the current branch. Leave changes uncommitted. No branches, worktrees, stash, pushes, issues, releases, live checks, production database access or shared server restarts. Keep credentials and environment contents out of output.

## Why this matters

After a close, a failed transcript check can be mistaken for success on retry. A stateful fake returned “already erased” on the second attempt with one total verification. The orphan sweep uses the same premature marker. This demonstrates missing verification, without establishing what the provider retained.

## Current state

**`lib/trigger-session-erasure.ts:158–170`** An open session must be trimmed before close. The marker currently precedes verification.

```ts
  const session = await steps.retrieve(chatId)
  if (!session) return "absent"
  if (session.erased && !session.open) return "already erased"

  if (session.open) {
    if (session.runId) await steps.stopRun(session.runId)
    await steps.trimOutput(chatId)
  }
  await steps.clearSnapshot(chatId)
  await steps.markErased(chatId)
  if (session.open) await steps.close(chatId, reason)
  await steps.verify(chatId)
  return "erased"
```

**`trigger/erase-orphan-sessions.ts:30–39`** The sweep skips ended sessions bearing the old tag. The generic sweep filters erased rows at lib/trigger-session-erasure.ts line 216.

```ts
          const ended =
            session.closedAt !== null ||
            (session.expiresAt !== null &&
              session.expiresAt.getTime() <= Date.now())
          yield {
            externalId: session.externalId,
            createdAt: session.createdAt,
            // An erasure that stopped before closing is finished next time
            erased: session.tags.includes(ERASED_TAG) && ended,
          }
```

**`services/account.ts:90–96`** Keep the account error contract. services/chat-erasure.ts lines 10–16 instead capture errors so ordinary chat deletion can proceed.

```ts
  eraseChat: async (chatId) => {
    try {
      await eraseChatSession(chatId, "account_deleted")
    } catch (cause) {
      Sentry.captureException(cause)
      throw new Error("Couldn't close your conversations. Try again.")
    }
```

**`tests/trigger-session-erasure.test.ts:23–32`** Extend this injectable fake with mutable session state.

```ts
  const fake: ErasureSteps = {
    retrieve: async () => state,
    stopRun: record("stop"),
    trimOutput: record("trim"),
    clearSnapshot: record("snapshot"),
    markErased: record("mark"),
    close: record("close"),
    verify: record("verify"),
    ...overrides,
  }
```

**`scripts/verify-trigger-erasure.ts:149–159`** The opt-in live checker encodes the old tag and no-op behavior. Update its assertions only.

```ts
const session = await sessions.retrieve(chatId)
check("the session is closed", session.closedAt !== null)
check(
  "metadata and tags hold only the erasure marker",
  JSON.stringify(session.tags) === '["erased"]' &&
    typeof session.metadata?.erasedAt === "string" &&
    Object.keys(session.metadata ?? {}).length === 1
)
check(
  "a second erasure is a no-op",
  (await eraseChatSession(chatId, "verify-erasure")) === "already erased"
```

## Scope

Edit only the following paths, plus this plan’s execution record and its index row.

- `lib/trigger-session-erasure.ts`
- `trigger/erase-orphan-sessions.ts`
- `tests/trigger-session-erasure.test.ts`
- `docs/data-retention.md`
- `scripts/verify-trigger-erasure.ts`

**Out of scope** — No changes to cancellation semantics, key destruction, billing retention, the account API, provider data or schema. No bulk cleanup job.

## Conventions and tools

Use the existing pnpm 10 workspace and strict TypeScript. Target Node 24. Use installed dependencies without reinstalling. Read `node_modules/next/dist/docs/01-app/01-getting-started/02-project-structure.md` before coding. Review `docs/data-retention.md` for the affected lifecycle.

Use `node:test` and `node:assert/strict` with the existing tsx runner. No environment file, real messages, external providers or spent credits. In database tests start `startTestDatabase()` in before(), then dynamically import the database and services. Stop it in after(). Scope every query by the authenticated owner.

## Commands and expected results

| Purpose | Command | Success |
|---|---|---|
| Toolchain | `pnpm --version && node --version` | Both available |
| Focused | `pnpm exec tsx --test tests/trigger-session-erasure.test.ts tests/api-v1-tenancy.test.ts` | Exit 0 after the fix |
| Lint | `pnpm exec eslint lib/trigger-session-erasure.ts trigger/erase-orphan-sessions.ts tests/trigger-session-erasure.test.ts scripts/verify-trigger-erasure.ts` | Exit 0 |
| Format | `pnpm exec prettier --check lib/trigger-session-erasure.ts trigger/erase-orphan-sessions.ts tests/trigger-session-erasure.test.ts scripts/verify-trigger-erasure.ts` | All edited TypeScript passes |
| Type check | `pnpm typecheck --incremental false` | Exit 0 |
| Offline suite | `pnpm test` | Zero failures |
| CI build | `pnpm build` | Next.js and custom server bundle both succeed on Node 24 |

Limit formatting to files this plan actually changes. CI builds use placeholder configuration. Report the build separately if it was not run locally. An expected failing regression below is a baseline observation, never a passing final gate.

## Steps

### 1. Model an interrupted deletion

- In `tests/trigger-session-erasure.test.ts` make close and marker writes mutate a shared fake. Fail verify once after close, then retry with the same provider state.
- Add an interruption after close and a permanent verify failure. Require a second verify and no second trim. The old closed-and-marked fixture must distinguish legacy from verified markers.

**Verify** — `pnpm exec tsx --test tests/trigger-session-erasure.test.ts`

The retry test fails because verify ran once. Keep unrelated trim and absent-session checks green.

### 2. Separate scrubbing from successful verification

- In `lib/trigger-session-erasure.ts` distinguish a scrubbed pending tag from a new, versioned verified tag. Scrub metadata and replace identifying tags before closing.
- After close, require verify to accept only a missing transcript or a valid empty messages array, then publish the verified marker with minimal metadata.
- For example, keep erasedAt as the only metadata property and use distinct erased-pending and erased-verified-v2 tags. Read tags in retrieve as well as list.
- Use the same exported marker predicate for retrieval and listing. Only a verified ended session can short-circuit.
- For closed pending or legacy records, clear any remaining snapshot, verify and finalize without trim. A failed final marker write remains retryable. Keep 404 session absence distinct from an unreadable response.
- Verify support for post-close metadata updates against the SDK/provider contract first. Existing code attempts updates on closed sessions but that alone does not prove support.

**Verify** — `pnpm exec tsx --test tests/trigger-session-erasure.test.ts`

Stateful retries recheck until successful. Once verified, the next call returns already erased without provider mutations. Malformed successful responses fail closed.

### 3. Make orphan selection use the same completion rule

- Update `trigger/erase-orphan-sessions.ts` to skip only ended verified sessions. Exercise actual tag classification with old, pending, verified, open, expired, missing and recent fixtures.
- Keep the existing age, live-chat exclusion, failure counts and bounds. Update `docs/data-retention.md` and the marker checks in scripts/`verify-trigger-erasure.ts` to describe the new evidence of completion.
- Do not execute that live script.

**Verify** — `pnpm exec tsx --test tests/trigger-session-erasure.test.ts tests/api-v1-tenancy.test.ts`

All pass, including a failed sweep followed by a successful retry and account deletion failure propagation.

## Test plan

- Use injected ErasureSteps and fake list iterators. Test the order stop, trim, scrub snapshot and identity, close, verify, final marker.
- A live chat is excluded from orphan processing. An unresolved account deletion stays retryable. A second completed deletion is idempotent.

## Done criteria

- [x] `pnpm exec tsx --test tests/trigger-session-erasure.test.ts tests/api-v1-tenancy.test.ts` exits 0 with the new assertions active.
- [x] Scoped ESLint and Prettier checks above exit 0.
- [x] `pnpm typecheck --incremental false` and `pnpm test` exit 0. Record totals and any separate CI build result.
- [x] `git diff --check -- lib/trigger-session-erasure.ts trigger/erase-orphan-sessions.ts tests/trigger-session-erasure.test.ts docs/data-retention.md scripts/verify-trigger-erasure.ts` exits 0. Compare `git status --short` with the initial inventory to verify all new edits are in scope.
- [x] Record verification below, then mark row 021 DONE in `plans/README.md`. Keep release status separate.

## STOP conditions

If the provider disallows writes after close or cannot distinguish the completion marker in list and retrieve, stop and report the need for durable local verification state. Never promote an early marker to proof.

Stop and report conflicting drift, a failed gate that persists after a reasonable correction, or a required edit beyond scope. Record the failing command and the smallest unresolved decision. Never discard another session’s work.

## Maintenance and release

The old tag alone cannot attest to successful verification. Preserve bounded sweep progress and treat provider eventual consistency as a retry, without claiming physical deletion of all stream records.

Railway and Trigger.dev. Coordinate both readers and writers. Deploy the corrected sweeper before relying on the new state.

## Execution record

Verified locally on main at `60b0698` plus the uncommitted queue. 41 focused tests and 1459 full-suite tests passed. Scoped ESLint, Prettier, non-incremental type checking and diff checks passed. The combined local Node 24 production build passed with CI placeholders. Hosted CI and release checks remain pending. SDK and management API checked. Post-close writes require a confirmed response. Live erasure script intentionally not run.
