# Plan 020 — Approve only the email revisions reviewed on the web

> Read the full plan, run the drift check, then work through the gates in order. Record results here and update only row 020 in `plans/README.md` unless the reviewer maintains the index.

## Status

- DONE · Finding #1 · P1 · Correctness · approvals
- Effort M (about one day) · Change risk MED · Confidence HIGH
- Dependencies — None
- Planned at commit `60b0698`, 2026-12-21 (America/Chicago)

## Drift check and Git workflow

Run first from the root of `ai-teammates`. Compare committed, staged, unstaged and new paths to the excerpts below. Expected changes from earlier work are acceptable only when the required behavior still holds. Preserve other sessions’ edits and existing index entries.

```sh
git status --short --branch
git diff --stat 60b0698..HEAD -- components/approval-card.tsx components/email-draft-card.tsx components/approval-batch-review.tsx actions/approvals.ts services/approvals.ts lib/approvals.ts tests/approval-card.test.tsx tests/approval-execution.test.ts tests/api-v1-tenancy.test.ts docs/email-drafts.md plans/020-review-batch-email-edits.md plans/README.md
git diff HEAD -- components/approval-card.tsx components/email-draft-card.tsx components/approval-batch-review.tsx actions/approvals.ts services/approvals.ts lib/approvals.ts tests/approval-card.test.tsx tests/approval-execution.test.ts tests/api-v1-tenancy.test.ts docs/email-drafts.md
```

Stay on the current branch. Leave changes uncommitted. No branches, worktrees, stash, pushes, issues, releases, live checks, production database access or shared server restarts. Keep credentials and environment contents out of output.

## Why this matters

Approve all submits a batch ID and a decision while the edits live in React Hook Form. A mocked approval reproduced zero draft writes and the unsaved body still visible beside “Sent”. The stored recipient can also differ. No mail was delivered in the audit. Keep bulk approval usable for reviewed batches and make the actual approved content unambiguous.

## Current state

**`components/approval-card.tsx:169–175`** Bulk submission has no draft revision. The same bar appears on sibling cards and under the form at lines 291–308. Polling sets only state at 231–245.

```tsx
  async function decideAll(decision: "approve" | "deny") {
    if (!batch.id || batchBusy) return
    setBatchBusy(decision)
    try {
      const api = await load()
      if (!api.decideApprovalBatch) return
      const result = await api.decideApprovalBatch(batch.id, decision)
```

**`components/email-draft-card.tsx:60–71`** These defaults initialize the form once. Only a local action resets it at 88–97.

```tsx
  const revision = useRef(draft.revision)
  const form = useForm<EmailContent>({
    resolver: zodResolver(emailContentSchema),
    defaultValues: {
      to: draft.to,
      cc: draft.cc,
      bcc: draft.bcc,
      subject: draft.subject,
      body: draft.body,
    },
  })
  const editable = state === "pending" && !pending
```

**`lib/approvals.ts:687–695`** The batch path supplies no expected arguments. See batchItems at 643–657 and the single wake in finally at 709–733.

```ts
    for (const item of waiting) {
      try {
        const result = await recordApprovalDecision(
          userId,
          item.id,
          decision,
          undefined,
          run
        )
```

**`lib/approvals.ts:501–508`** Reuse this atomic decision predicate. The single-send service builds expected arguments in services/approvals.ts at 144–162.

```ts
    .where(
      and(
        eq(approvals.id, approvalId),
        eq(approvals.userId, userId),
        eq(approvals.state, "pending"),
        gt(approvals.expiresAt, new Date()),
        ...(email ? [eq(approvals.arguments, email.expectedArguments)] : [])
      )
```

**`tests/approval-card.test.tsx:143–148`** Use staged mail in fixtures. The generic heldEmail helper in tests/approval-execution.test.ts at 223–245 stores raw provider arguments.

```tsx
test("email Send and Discard attach to confirmations, while Save stays an unsent draft", async () => {
  const draft = publicEmailDraft(stageEmailDraft(emailTool, emailInput)!)!
  for (const action of ["send", "discard", "save"] as const) {
    const cursors: (number | undefined)[] = []
    const api = {
      getApproval: async () => ({ state: "pending", emailDraft: draft }),
```

**`docs/email-drafts.md:10–14`** Preserve this exact review contract. Keep account and reply bindings server-owned.

```text
Both clients load `emailDraft` from the owner-scoped approval endpoint. Save
persists edits; Send atomically persists edits and approves that exact call;
Discard denies it without requiring valid form fields. Revisions and a
compare-and-set on the saved arguments prevent a stale device from overwriting
or approving another device's edits. Reply identifiers and account bindings
```

## Scope

Edit only the following paths, plus this plan’s execution record and its index row.

- `components/approval-card.tsx`
- `components/email-draft-card.tsx`
- `components/approval-batch-review.tsx` (create)
- `actions/approvals.ts`
- `services/approvals.ts`
- `lib/approvals.ts`
- `tests/approval-card.test.tsx`
- `tests/approval-execution.test.ts`
- `tests/api-v1-tenancy.test.ts`
- `docs/email-drafts.md`

**Out of scope** — No native API changes, automatic saves, provider calls, approval-rule changes or alternate execution paths. The new review is a web safeguard on an existing action.

## Conventions and tools

Use the existing pnpm 10 workspace and strict TypeScript. Target Node 24. Use installed dependencies without reinstalling. Read `node_modules/next/dist/docs/01-app/01-getting-started/05-server-and-client-components.md` before coding. Also read `07-mutating-data.md` in that directory. Keep actions thin and authenticate on the server. Return expected web errors as typed data. Review `docs/email-drafts.md` for the affected lifecycle.

Use `node:test` and `node:assert/strict` with the existing tsx runner. No environment file, real messages, external providers or spent credits. In database tests start `startTestDatabase()` in before(), then dynamically import the database and services. Stop it in after(). Scope every query by the authenticated owner. In component tests load the DOM helper first, or retain the existing avatar-motion helper which loads it. Keep compact shared controls, visible keyboard focus, reduced motion and phone-width layouts per DESIGN.md.

## Commands and expected results

| Purpose | Command | Success |
|---|---|---|
| Toolchain | `pnpm --version && node --version` | Both available |
| Focused | `pnpm exec tsx --test tests/approval-card.test.tsx tests/email-draft-card.test.tsx tests/approval-execution.test.ts tests/api-v1-tenancy.test.ts` | Exit 0 after the fix |
| Lint | `pnpm exec eslint components/approval-card.tsx components/email-draft-card.tsx components/approval-batch-review.tsx actions/approvals.ts services/approvals.ts lib/approvals.ts tests/approval-card.test.tsx tests/approval-execution.test.ts tests/api-v1-tenancy.test.ts` | Exit 0 |
| Format | `pnpm exec prettier --check components/approval-card.tsx components/email-draft-card.tsx components/approval-batch-review.tsx actions/approvals.ts services/approvals.ts lib/approvals.ts tests/approval-card.test.tsx tests/approval-execution.test.ts tests/api-v1-tenancy.test.ts` | All edited TypeScript passes |
| Type check | `pnpm typecheck --incremental false` | Exit 0 |
| Offline suite | `pnpm test` | Zero failures |
| CI build | `pnpm build` | Next.js and custom server bundle both succeed on Node 24 |

Limit formatting to files this plan actually changes. CI builds use placeholder configuration. Report the build separately if it was not run locally. An expected failing regression below is a baseline observation, never a passing final gate.

## Steps

### 1. Reproduce the mismatch

- In `tests/approval-card.test.tsx` render two cards with the same batch, including one editable draft.
- With the injected API, change To and body without saving and attempt the sibling’s Approve all, accepting a disabled button as a safe result. Assert no decision yet.
- Use the JSDOM window’s CustomEvent for batch events and restore test globals. Capture the visible content after a simulated remote execution as a separate test.

**Verify** — `pnpm exec tsx --test tests/approval-card.test.tsx`

The current card calls the decision immediately or displays stale Sent content. Confirm the assertions fail for those reasons.

### 2. Bind a web decision to an explicit review

- In `lib/approvals.ts` reuse the owner-scoped waiting selection and publicEmailDraft.
- Through `services/approvals.ts` and a signed-in action in `actions/approvals.ts` expose a web review of exact pending IDs, summaries and public draft fields including revisions. Never expose raw arguments.
- Validate unique IDs, batch and revisions with Zod. Have the signed-in action always pass an explicit web-review mode that rejects missing or invalid proof.
- Use a discriminated option on the existing service and library call so only the legacy API can omit this mode. Require this review for web bulk approve, including approvals initiated on non-email siblings.
- Compare the full pending set before any execution. Pass each reviewed draft’s matched server arguments as both expected and unchanged arguments to recordApprovalDecision for the final atomic check.
- Reject drift without running the changed item. Preserve the finally wake for partial outcomes, return a typed refresh result with the actual count and never auto-retry.
- Keep the existing installed-client call signature and decline path.
- Test mixed batches, changed revisions, newly pending items, expiry, cross-owner rejection and one wake using real staged arguments and a fake runner.

**Verify** — `pnpm exec tsx --test tests/approval-execution.test.ts tests/api-v1-tenancy.test.ts`

All pass. A mismatch before execution produces zero calls. A mid-loop change leaves that item pending and earlier decisions confirmed once.

### 3. Coordinate review and refresh across cards

- In `components/approval-card.tsx` and `email-draft-card.tsx` track dirty, saving and conflicting cards by approval ID within the mounted batch.
- Disable every bulk approval entry point in that batch while any draft has unsaved or in-flight edits. Explain that Save keeps the request pending and Discard denies the request.
- Use a small `approval-batch-review.tsx` dialog for batches with mail, showing saved To, Cc, Bcc, subject and body for every draft plus the other requests. Recheck the reviewed set at confirm.
- Preserve the shortcut for unchanged non-mail batches.
- Reconcile remote updates by revision, keep dirty pending edits with a conflict notice, and show authoritative content on settlement with any unsent local text clearly separate.
- Never silently replace edits or label them sent. Announce stale and partial results, refresh siblings after individual actions and restore focus. Document this web behavior in `docs/email-drafts.md`.

**Verify** — `pnpm exec tsx --test tests/approval-card.test.tsx tests/email-draft-card.test.tsx`

Both suites pass with sibling controls, a save in flight, stale review and remote Sent covered.

## Test plan

- Exercise edited and pristine mixed batches, review cancellation, sender and reply binding, single Send and Discard, ordinary non-email approval and unchanged decline-all.
- Assert one execution per approved ID and one combined wake. A changed recipient never reaches the fake runner without fresh review. Preserve confirmation cursors and no automatic resends.

## Done criteria

- [x] `pnpm exec tsx --test tests/approval-card.test.tsx tests/email-draft-card.test.tsx tests/approval-execution.test.ts tests/api-v1-tenancy.test.ts` exits 0 with the new assertions active.
- [x] Scoped ESLint and Prettier checks above exit 0.
- [x] `pnpm typecheck --incremental false` and `pnpm test` exit 0. Record totals and any separate CI build result.
- [x] `git diff --check -- components/approval-card.tsx components/email-draft-card.tsx components/approval-batch-review.tsx actions/approvals.ts services/approvals.ts lib/approvals.ts tests/approval-card.test.tsx tests/approval-execution.test.ts tests/api-v1-tenancy.test.ts docs/email-drafts.md` exits 0. Compare `git status --short` with the initial inventory to verify all new edits are in scope.
- [x] Record verification below, then mark row 020 DONE in `plans/README.md`. Keep release status separate.

## STOP conditions

Stop if the reviewed set cannot be compared before execution, a sibling can bypass the review, or implementing the safeguard would require changing the legacy mobile request.

Stop and report conflicting drift, a failed gate that persists after a reasonable correction, or a required edit beyond scope. Record the failing command and the smallest unresolved decision. Never discard another session’s work.

## Maintenance and release

Review any future approve-all entry point against dirty sibling cards and final saved revisions. Partial execution cannot be rolled back. Surface exactly what succeeded.

Railway and Trigger.dev for shared approval code. Installed app bulk behavior remains a separate review.

## Execution record

Verified locally on main at `60b0698` plus the uncommitted queue. 62 focused tests and 1457 full-suite tests passed. Scoped ESLint, Prettier, non-incremental type checking and diff checks passed. The combined local Node 24 production build passed with CI placeholders. Hosted CI and release checks remain pending. Also covered remote settlement in tests/email-draft-card.test.tsx. No live mail sent.
