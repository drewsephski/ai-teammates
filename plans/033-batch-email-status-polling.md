# Plan 033 — Share email approval refreshes across a reply

> Read the full plan, run the drift check, then work through the gates in order. Record results here and update only row 033 in `plans/README.md` unless the reviewer maintains the index.

## Status

- DONE · Finding #14 · P2 · Performance · approvals
- Effort M (about one day) · Change risk MED · Confidence HIGH
- Dependencies — [020](020-review-batch-email-edits.md)
- Planned at commit `60b0698`, 2026-12-21 (America/Chicago)

## Drift check and Git workflow

Run first from the root of `ai-teammates`. Compare committed, staged, unstaged and new paths to the excerpts below. Expected changes from earlier work are acceptable only when the required behavior still holds. Verify the required earlier work is present and tested before starting. Preserve other sessions’ edits and existing index entries.

```sh
git status --short --branch
git diff --stat 60b0698..HEAD -- components/approval-card.tsx hooks/use-approval-batch-status.ts actions/approvals.ts services/approvals.ts lib/approvals.ts tests/approval-card.test.tsx tests/api-v1-tenancy.test.ts tests/approval-execution.test.ts plans/033-batch-email-status-polling.md plans/README.md
git diff HEAD -- components/approval-card.tsx hooks/use-approval-batch-status.ts actions/approvals.ts services/approvals.ts lib/approvals.ts tests/approval-card.test.tsx tests/api-v1-tenancy.test.ts tests/approval-execution.test.ts
```

Stay on the current branch. Leave changes uncommitted. No branches, worktrees, stash, pushes, issues, releases, live checks, production database access or shared server restarts. Keep credentials and environment contents out of output.

## Why this matters

Each visible pending email polls every three seconds. Each call expires approvals, loads the row and scans the batch with arguments and results. At nominal cadence a batch with N email cards can read 20 × N² batch rows per minute. This is a source-derived estimate, not measured production latency. Share refreshes without weakening revision review.

## Current state

**`components/approval-card.tsx:235–245`** Baseline interval inside the per-card effect. The earlier review fix may already reconcile draft data. Preserve it.

```tsx
    const refresh = async () => {
      // A hidden tab doesn't need the live state and may hold a stale session
      if (document.visibilityState !== "visible") return
      try {
        const approval = await (await load()).getApproval(approvalId)
        if (current) setState(approval.state)
      } catch {
        /* Keep the saved card through a temporary network failure. */
      }
    }
    const timer = setInterval(() => void refresh(), 3000)
```

**`services/approvals.ts:64–71`** The full read returns the public draft and calls pendingInBatch.

```ts
    arguments: row.arguments,
    summary: row.summary,
    emailDraft: publicEmailDraft(row.arguments),
    // The reply's other requests: cards offer to decide them together while
    // two or more are waiting
    batchId: row.batchId,
    batchPending: await approvals.pendingInBatch(userId, row.batchId),
    state: row.state,
```

**`lib/approvals.ts:410–416`** A full read also expires all pending owner approvals.

```ts
export async function getApproval(userId: string, approvalId: string) {
  await expireApprovals(userId)
  const row = await db.query.approvals.findFirst({
    where: and(eq(approvals.id, approvalId), eq(approvals.userId, userId)),
  })
  if (!row) throw new Error("Approval not found")
  return row
```

**`lib/approvals.ts:660–665`** Counting currently loads all batchItems including results and arguments at 643–655.

```ts
export async function pendingInBatch(userId: string, batchId: string | null) {
  if (!batchId) return 0
  const now = Date.now()
  return (await batchItems(userId, batchId)).filter(
    (item) => item.state === "pending" && item.expiresAt.getTime() > now
  ).length
```

**`tests/approval-card.test.tsx:23–34`** Reuse the injected action interface and the DOM fixture.

```tsx
) {
  const api = {
    getApproval: async () => ({
      state: "pending",
      summary: "Submit the roster",
      toolkit: "notion",
      expiresAt: new Date(),
      emailDraft: undefined,
      kind: "app",
      hostname: null,
      action: null,
      alwaysAllowed: true,
```

## Scope

Edit only the following paths, plus this plan’s execution record and its index row.

- `components/approval-card.tsx`
- `hooks/use-approval-batch-status.ts` (create)
- `actions/approvals.ts`
- `services/approvals.ts`
- `lib/approvals.ts`
- `tests/approval-card.test.tsx`
- `tests/api-v1-tenancy.test.ts`
- `tests/approval-execution.test.ts`

**Out of scope** — No change to native endpoints, TTL, provider dispatch, standing rules, polling frequency for active cards, or the approval-review requirement. No cross-account cache, new library, persistent draft storage or broad use of full batch reads.

## Conventions and tools

Use the existing pnpm 10 workspace and strict TypeScript. Target Node 24. Use installed dependencies without reinstalling. Read `node_modules/next/dist/docs/01-app/01-getting-started/05-server-and-client-components.md` before coding. Also read `07-mutating-data.md` in that directory. Keep actions thin and authenticate on the server. Return expected web errors as typed data. Review `docs/email-drafts.md` for the affected lifecycle.

Use `node:test` and `node:assert/strict` with the existing tsx runner. No environment file, real messages, external providers or spent credits. In database tests start `startTestDatabase()` in before(), then dynamically import the database and services. Stop it in after(). Scope every query by the authenticated owner. In component tests load the DOM helper first, or retain the existing avatar-motion helper which loads it. Keep compact shared controls, visible keyboard focus, reduced motion and phone-width layouts per DESIGN.md.

## Commands and expected results

| Purpose | Command | Success |
|---|---|---|
| Toolchain | `pnpm --version && node --version` | Both available |
| Focused | `pnpm exec tsx --test tests/approval-card.test.tsx tests/approval-execution.test.ts tests/api-v1-tenancy.test.ts tests/email-draft-card.test.tsx` | Exit 0 after the fix |
| Lint | `pnpm exec eslint components/approval-card.tsx hooks/use-approval-batch-status.ts actions/approvals.ts services/approvals.ts lib/approvals.ts tests/approval-card.test.tsx tests/api-v1-tenancy.test.ts tests/approval-execution.test.ts` | Exit 0 |
| Format | `pnpm exec prettier --check components/approval-card.tsx hooks/use-approval-batch-status.ts actions/approvals.ts services/approvals.ts lib/approvals.ts tests/approval-card.test.tsx tests/api-v1-tenancy.test.ts tests/approval-execution.test.ts` | All edited TypeScript passes |
| Type check | `pnpm typecheck --incremental false` | Exit 0 |
| Offline suite | `pnpm test` | Zero failures |
| CI build | `pnpm build` | Next.js and custom server bundle both succeed on Node 24 |

Limit formatting to files this plan actually changes. CI builds use placeholder configuration. Report the build separately if it was not run locally. An expected failing regression below is a baseline observation, never a passing final gate.

## Steps

### 1. Measure the repeated work offline

- In `tests/approval-card.test.tsx` render three pending staged emails in one batch, another batch and an unbatched email. Count API invocations, separating initial loads from scheduled ticks.
- Supply a controllable clock, visibility and deferred reads. Assert one status refresh per batch per interval after registration, no overlaps and no new calls while hidden. Restore timer globals after cleanup.

**Verify** — `pnpm exec tsx --test tests/approval-card.test.tsx`

The old implementation schedules independent reads per pending card. The same-batch call-count assertion fails.

### 2. Build a bounded owner-scoped projection

- In `lib/approvals.ts` make pendingInBatch use an aggregate with owner, batch, state and expiry predicates. Keep full batchItems only where execution or explicit review needs it.
- Add an internal web status read in the same module and `services/approvals.ts`, exposed by `actions/approvals.ts` using signedIn.
- Validate a bounded distinct list of subscribed IDs and require matching owner and batch, including the null-batch case.
- Expire once per group and return only ID, state, pending count and the draft revision needed for reconciliation. Use a single bounded projection, deriving revisions from the stored format via existing email helpers.
- Never return raw arguments or results. Fetch full public detail only on revision change or settlement.
- Add tests for mixed, expired, foreign and missing IDs in `tests/api-v1-tenancy.test.ts` and count equivalence in `tests/approval-execution.test.ts`.

**Verify** — `pnpm exec tsx --test tests/api-v1-tenancy.test.ts tests/approval-execution.test.ts`

No other owner’s records, raw payloads or stale counts. A constant number of database statements handles each bounded group.

### 3. Share the timer and protect edits

- Implement `hooks/use-approval-batch-status.ts` and integrate it into `components/approval-card.tsx`. Use a stable loader identity for default server actions so per-card closures do not create separate queues.
- Use one subscription per mounted request with grouped, bounded refresh work, isolated by signed-in UI lifetime, API instance and batch. Use a per-ID key for unbatched requests.
- Coalesce immediate invalidations after decisions. Schedule after settlement, skip hidden tabs, catch up once on visibility, and release timers, listeners and subscriptions on final unmount.
- Invalidate late results after account change, local save or decision. Preserve dirty edits and revision-aware review, batch counts and terminal content.
- Keep full initial loads and decision-time validation authoritative. Test Strict Mode, network errors, rapid updates and unmount.

**Verify** — `pnpm exec tsx --test tests/approval-card.test.tsx tests/email-draft-card.test.tsx`

One tick for three siblings, independent other batches, no hidden or overlapping reads, one recovery after failure and no regression in review or Sent content.

## Test plan

- Use deterministic counters, including two different injected APIs with the same batch ID. Verify an in-flight old result cannot undo Send, Save, Discard or sibling decisions.
- Test the aggregate against the former semantics for expired and pending items, refresh settled content only when needed, and confirm no active timers after cleanup. Assert request growth by batch with an explicit chunk bound.

## Done criteria

- [x] `pnpm exec tsx --test tests/approval-card.test.tsx tests/approval-execution.test.ts tests/api-v1-tenancy.test.ts tests/email-draft-card.test.tsx` exits 0 with the new assertions active.
- [x] Scoped ESLint and Prettier checks above exit 0.
- [x] `pnpm typecheck --incremental false` and `pnpm test` exit 0. Record totals and any separate CI build result.
- [x] `git diff --check -- components/approval-card.tsx hooks/use-approval-batch-status.ts actions/approvals.ts services/approvals.ts lib/approvals.ts tests/approval-card.test.tsx tests/api-v1-tenancy.test.ts tests/approval-execution.test.ts` exits 0. Compare `git status --short` with the initial inventory to verify all new edits are in scope.
- [x] Record verification below, then mark row 033 DONE in `plans/README.md`. Keep release status separate.

## STOP conditions

Stop if a safe mounted account boundary cannot be established, a changed draft cannot be reconciled without losing edits, or polling would mutate an approval beyond the existing expiry behavior.

Stop and report conflicting drift, a failed gate that persists after a reasonable correction, or a required edit beyond scope. Record the failing command and the smallest unresolved decision. Never discard another session’s work.

## Maintenance and release

Recheck query counts when approval fields change. A low client request count alone will not catch a server loop of full getApproval calls. Keep the decision path independent of cached status.

Railway and Trigger.dev for shared approval code. Web-only read optimization, with no new user-facing capability or installed-client contract.

## Execution record

Verified locally on main at `60b0698` plus the uncommitted queue. 69 focused tests and 1489 full-suite tests passed. Scoped ESLint, Prettier, non-incremental type checking and diff checks passed. The combined local Node 24 production build passed with CI placeholders. Hosted CI and release checks remain pending. The full suite caught a missing computer-approval loading card during Clerk initialization. Restored the card before rerunning the focused and full suites. Polling coverage uses a controllable clock and injected APIs.
