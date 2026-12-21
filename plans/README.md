# Implementation plans

## Current implementation queue · 2026-12-21

All 14 plans were implemented locally on main in priority order, starting at `60b0698`. Each plan passed its focused tests, full offline suite, type check, lint, formatting and diff check before the next plan began. The final run passed **1,489 tests**. A separate local Node 24 production build with CI placeholders passed for Next.js and the custom server. Release preparation included a separate, scoped production schema push for 029. PostgreSQL confirmed the nullable column and valid index, and a second scoped preview found no remaining changes.

| Plan | Finding | Work | Priority | Effort | Change risk | Requires | Status |
|---|---|---|---|---|---|---|---|
| [020](020-review-batch-email-edits.md) | #1 | Approve only the email revisions reviewed on the web | P1 | M | MED | — | DONE |
| [021](021-verify-session-erasure.md) | #2 | Require transcript verification before marking erasure complete | P1 | M | MED | — | DONE |
| [022](022-keep-routine-bot-identity.md) | #3 | Keep group routines bound to their assigned bot | P1 | M | MED | — | DONE |
| [023](023-serialize-suggestion-preferences.md) | #4 | Preserve concurrent For You app opt-outs | P1 | S | MED | — | DONE |
| [024](024-patch-desktop-websocket.md) | #5 | Update the desktop gateway’s direct ws dependency | P1 | S | LOW | — | DONE |
| [025](025-reset-timed-run-status.md) | #6 | Start each timed routine with its own status | P1 | S | MED | — | DONE |
| [026](026-count-paid-computer-steps.md) | #7 | Stop paid computer continuations when computer time is spent | P1 | S | LOW | — | DONE |
| [027](027-confirm-stop-before-erasure.md) | #8 | Confirm the active turn stopped before trimming a session | P1 | M | MED | 021 | DONE |
| [028](028-report-interrupted-work.md) | #9 | Report interrupted work accurately in routine history and notifications | P1 | M | MED | — | DONE |
| [029](029-match-recovery-to-routine-run.md) | #10 | Use the exact routine run when recovering a stopped task | P1 | M | MED | 025, 028 | DONE |
| [030](030-retry-web-group-create.md) | #11 | Reuse the web group request ID after a lost response | P2 | S | LOW | — | DONE |
| [031](031-discard-stale-sidebar-order.md) | #12 | Discard obsolete sidebar ordering after a server refresh | P2 | S | LOW | — | DONE |
| [032](032-bound-history-per-routine.md) | #13 | Fetch recent history independently for each routine | P2 | S | LOW | — | DONE |
| [033](033-batch-email-status-polling.md) | #14 | Share email approval refreshes across a reply | P2 | M | MED | 020 | DONE |

S means hours and M means about one day including regression tests. Risk measures the chance of a regression from the proposed change. Confidence in the underlying findings is high. The estimates exclude external release QA.

### Dependencies and shared files

| Order | Reason |
|---|---|
| 020 → 033 | Establish what an approved email revision means before changing status polling. Refreshes must preserve unsaved edits and show the actual submitted content. |
| 021 → 027 | Establish verified completion and retry eligibility before tightening cancellation. Both plans edit the erasure coordinator and its fakes. |
| 025 + 028 → 029 | Recovery needs a fresh status for each claim and truthful end-of-turn reports. Plan 029 ties them together using the originating run ID. |

Keep the other plans in priority order. Coordinate 022, 025, 029 and 032 in `lib/routines.ts`, and 022, 026, 028 and 029 in `trigger/chat.ts`. Plans 020, 030 and 033 share the tenancy test file. Preserve earlier edits when a shared file has moved since the baseline. These overlaps do not require combining plans.

### Execution and release tracking

- Start with the drift check in each file. Compare current behavior, including uncommitted changes, against the recorded excerpts. Stop on a conflicting change or an invalid assumption. Never reset another session’s edits.
- Update the individual execution record and the matching row only. Use TODO, IN PROGRESS, DONE, BLOCKED with a reason, or REJECTED with a reason. DONE means the local gates passed. Record external checks and release status separately.
- No plan authorizes a branch, commit, push, external issue, paid call, database push or deployment. A main push releases Railway. Trigger.dev runs separately and requires its own authorized deployment for worker and shared runtime changes.
- Plan 029 adds a nullable `activity_events.routine_run_id` column and an index. The authorized `pnpm db:push` for this release filtered both schema and introspection to `activity_events`. It left unrelated defaults and primary keys untouched. No migrations or backfills. No other plan calls for a schema change.
- Plan 021 checks the response of the final [session update](https://trigger.dev/docs/management/sessions/update) and fails closed. Verify post-close writes against the live provider before relying on that marker. Plan 023 has single-connection PGlite coverage only.
- Plan 024 resolves direct `ws` to 8.23.4. The production audit still flags 8.17.1 through Trigger.dev's socket.io-client dependency. See the plan for advisory IDs.
- The local suite excludes signed-in UI checks, hosted CI, live provider calls and independent PostgreSQL contention tests. The offline suite emitted React `act` warnings for ScrollArea and lazy loading in the tool-card test.

### Audit evidence and limits

At `60b0698`, type checking, scoped ESLint and all 1,452 offline tests passed. Additional offline checks reproduced the approval display mismatch (020), skipped verification on retry (021), stale run summary (025), false recovery from unrelated activity (029), repeated sidebar order (031) and truncated per-routine history (032). The email check used a fake API. The session check used an injected provider. PGlite does not establish contention between independent PostgreSQL connections.

The other findings are based on code and contract review. The [ws advisory](https://github.com/advisories/GHSA-37g9-w4hg-h9qr) was matched to the root lockfile resolution and desktop gateway imports. No live attacks, hosted settings checks, real email, provider erasure, signed-in device tests or production build were part of this planning pass. The mobile checkout was outside the full audit.

### Considered and rejected or deferred

- Keep the original 001–019 records below. Plan 014 protects keyed retries. Plan 030 supplies the missing web key. Plan 008 remains deferred. No historical handoff was superseded.
- A skipped erasure check does not establish retained provider content. A redundant continuation does not establish excess sandbox use. Neither plan assumes those outcomes.
- Broad dependency upgrades, changing independent pin semantics, increasing the global history cap and matching stopped runs by time alone are excluded. Each would leave unnecessary risk or fail the regression.
- Answering routine questions in context, expanded history browsing and Markdown export for Docs remain unselected product options.

## Completed implementation queue · 2026-12-20

All eleven plans are implemented and verified locally in order. The final checkout passed typechecking and all 1,448 offline tests, up from 1,408 at the audit baseline. ESLint and Prettier passed for all 28 changed TypeScript files. Each plan records its focused checks and full-suite result.

After the individual checks, `pnpm build` passed on Node 24.24.0, generating 114 pages and bundling the custom server. `node --check .server/server.mjs` passed. Track Railway and Trigger.dev deployments separately from these build results. The signed-in gift check remains release QA.

The finding numbers refer to the original audit at `0c938e4` on main. Plan numbers continue the existing sequence. The November release record follows this section and remains separate.

| Plan | Finding | Work | Priority | Effort | Change risk | Requires | Status |
|---|---|---|---|---|---|---|---|
| [009](009-fresh-anthropic-consent.md) | #1 | Recheck Anthropic permission for each new operation | P1 | S | MED | — | DONE |
| [010](010-retry-turn-credits.md) | #2 | Retry failed turn credits without duplicating refunds | P1 | M | MED | — | DONE |
| [011](011-respect-task-budget-on-follow-ups.md) | #6 | Stop paid suggestions when a task reaches its budget | P1 | S | LOW | 010 | DONE |
| [012](012-serialize-routine-capacity.md) | #3 | Serialize routine creation at the account limit | P1 | M | MED | — | DONE |
| [013](013-bind-routine-history-to-run.md) | #4 | Resume approvals with the originating routine’s history | P1 | M | MED | — | DONE |
| [014](014-idempotent-group-membership.md) | #5 | Keep group membership unchanged on create retries | P1 | S | LOW | — | DONE |
| [015](015-batch-chat-access-checks.md) | #7 | Check group entitlements once per session request | P2 | S | MED | — | DONE |
| [016](016-trim-workspace-polling.md) | #8 | Load only the data needed for workspace activity | P2 | M | LOW | — | DONE |
| [017](017-show-only-upcoming-gift-routines.md) | #9 | Offer gift scheduling only for upcoming routines | P2 | S | MED | — | DONE |
| [018](018-recover-gift-greeting.md) | #10 | Recover the gift routine brief when a chat opens first | P2 | M | MED | — | DONE |
| [019](019-complete-worker-deployment-checklist.md) | #11 | Complete the Trigger.dev production configuration checklist | P3 | S | LOW | — | DONE |

S means hours and M means about one day, including regression tests. Confidence in the underlying findings is high. These are estimates for one executor. Risk refers to changing the implementation.

### Order and dependencies

```text
Privacy and billing     009 → 010 → 011
Reliability             012 → 013 → 014
Performance             015 → 016
Gift experience         017 → 018
Deployment docs         019
```

- The arrows above show the requested order. The only required predecessor is **010 before 011**. Settle and test refunds before changing optional spend. Keep the subsequent routine-history edits in 013 separate from both changes in `trigger/chat.ts`.
- Run 012 before 017 so the gift preview work keeps the concurrent capacity checks green. Both touch gift tests. Apply 018 after 017 so a recovered greeting respects the final occurrence of a finite series.
- Sequence 014 before 015 in `lib/teammates.ts`. Retain 015's member authorization when touching `services/chats.ts` in 018. These are coordination points, not new feature dependencies.
- 016 and 019 can be verified independently. Plan 008 remains deferred and does not block this queue.

### Execution and release tracking

Read each plan in full and run its drift check including uncommitted edits. Expected changes from earlier plans are allowed. Do not discard another session's work. Executors update their own row and execution record with evidence. Use TODO, IN PROGRESS, DONE, BLOCKED with reason, or REJECTED with reason. DONE means local verification passed. Record releases separately. No plan authorizes a commit, push, deployment, database write to production or paid check.

Worker changes require a separately authorized Trigger.dev deployment. A main push releases Railway automatically. Plans 009, 012, 014, 015 and 017 touch shared code. Plans 010, 011 and 013 target the worker. Plans 016 and 018 target Railway and 019 is documentation only. Recheck imports at execution time.

### Baseline and scope

At `0c938e4`, `pnpm typecheck --incremental false`, scoped ESLint and all 1,408 existing offline tests passed during the audit. Additional checks reproduced stale consent, selection of the wrong routine's history, four routines on a three-routine plan, and nine members in an eight-member group. The remaining findings came from source and existing fixtures. These results predate implementation.

This was a standard review of high-change and high-impact areas of the web and worker repository. It did not verify hosted settings, a production build, signed-in browser flows, physical devices, external providers, or the separate mobile checkout.

### Findings considered and rejected or deferred

- The failed-credit problem concerns a rejected ledger write. Worker death and durable reconciliation are separate and remain outside this queue.
- The delayed-approval case concerns which messages the model sees. It did not establish execution of a different stored action. Keep the approval gate unchanged.
- The service correctly omits expired gift routines. The discrepancy is in the choices displayed before claim. Recreating expired schedules would change the intended behavior.
- Preserving per-request gift freshness is intentional. Do not replace repeated entitlement reads with a shared positive cache.
- The dependency audit reported advisories, but the review did not establish affected runtime behavior for a specific additional remediation. Avoid a blanket dependency upgrade under these plans.
- Active-thread navigation, full conversation search and restoring empty group chats are separate product decisions. No implementation plans for them were requested.

## Historical implementation queue · 2026-11-02

Prepared with the improve skill on **2026-11-02 (America/Chicago)** against commit **7d4d373** in `/Users/drewsepeczi/ai-teammates`.

The owner selected audit findings #1–5 in order, explicitly kept #4 and #5 separate, selected #6 paired with documentation finding #8, and requested an immediate unsupported-file rejection before later full web attachment support. Implementation of 001–007 was authorized on 2026-11-02; 008 remains deferred. The implementation evidence below records local verification before release. The owner subsequently authorized committing and deploying 001–007; see the release note at the end. No branch or worktree was created.

## Execution order and status

1. [001 — Upgrade Next.js and verify compatibility](001-upgrade-nextjs.md) — **P1 · S–M · MED risk · DONE**. Finding #1. First in the selected sequence.
2. [002 — Bind worker turns to the trusted session](002-bind-worker-session.md) — **P1 · M · MED risk · DONE**. Finding #2. After 001.
3. [003 — Enforce the input limit during streaming](003-stream-chat-request-limit.md) — **P1 · S · LOW risk · DONE**. Finding #3. After 002; retain its input checks.
4. [004 — Recover failed event deliveries safely](004-retry-failed-event-deliveries.md) — **P1 · S · LOW risk · DONE**. Finding #4. After 003; finish and verify this change independently.
5. [005 — Atomic event admission and stable run IDs](005-atomic-event-admission.md) — **P1 · L · MED risk · DONE**. Finding #5. Only after 004. Larger than the initial estimate because identities also drive accounting, approvals and run recovery.
6. [006 — Attachment lifecycle, recovery and contract correction](006-attachment-lifecycle-and-contract.md) — **P1 · M–L · MED risk · DONE**. Findings #6 + #8 together. Next after the first five; relies on trusted worker identity from 002.
7. [007 — Explicitly reject unsupported web files](007-reject-unsupported-web-files.md) — **P2 · S · LOW risk · DONE**. Immediate interim response to #7; no technical prerequisite. It may be executed before 006, independently of the ordered 001–005 chain. “Immediate” means do not defer this fix until full upload support.
8. [008 — Full web attachment and conversation-context support](008-web-attachment-support.md) — **P2 · L · MED risk · TODO — DEFERRED**. Future feature work, not the interim fix. Requires completed 006 and 007 and a refresh against their actual interfaces before execution.

Status vocabulary: TODO / IN PROGRESS / DONE / BLOCKED (reason) / REJECTED (reason). Executors update only their row and plan evidence. DONE means the plan's local done criteria passed; deployments and real-device verification are tracked separately.

## Dependency notes

```text
Requested sequence: 001 -> 002 -> 003 -> 004 -> 005 -> 006
Immediate independent fix: 007
Deferred full web support: (006 + 007) -> 008
```

- Do not combine 004 and 005 into one implementation. The first fixes retry cleanup with a post-attempt boundary; the second changes database admission and event identity. Keep the first regression intact.
- 002 and 003 both touch the input proxy; execute sequentially. 002 also protects worker identity for legacy clients that bypass the proxy.
- 006 includes both the code and stale-contract repair. Its acceptance boundary is worker validation, not an HTTP append acknowledgment; unavailable old references must not block future text replies.
- 007 is intentionally small and application-owned. 008 replaces its blanket restriction only after all supported file input/send/retry paths work.
- Known prerequisite changes are expected drift. Inspect and preserve those diffs even when they are uncommitted; unexplained source drift is a STOP condition.
- Schema changes in 005/006 require a reviewed, separately authorized `pnpm db:push` before a release. No migrations or backfills.
- Worker/lib changes need a separately authorized Trigger deploy as well as any Railway release. Do not treat a push as harmless: main pushes deploy Railway.

## Verification baseline and scope

At 7d4d373, the audit ran `pnpm typecheck --incremental false`, `pnpm test` (**1,131 passed**), and lint on the reviewed source files, all successfully. Additional offline PGlite probes reproduced event cap overflow, suppressed retries and missing-attachment follow-up failures. Dependency applicability was checked against the official Next advisory.

This was a standard audit of high-change/high-risk areas, not every source file. It did not verify live provider behavior, current production configuration, signed-in browser/device flows, the separate mobile repository, or a production build. No live exploit of the session-binding issue was attempted. Plan 002 requires a proper offline SDK input-boundary regression rather than elevating static evidence to a proven remote exploit.

Each plan is standalone: current-state excerpts, scope, architecture constraints, commands, tests, done criteria, STOP conditions and release implications are inlined. Commands in plans are for their future executor; they have not been run as implementation steps by the advisor.

## Findings considered and rejected or deferred

- Image-file hydration bypass: rejected. The installed AI SDK maps both image and PDF UI files to the file parts handled by hydration; checked offline.
- Analytics OAuth callback leakage: rejected for the inspected path because the installed analytics SDK excludes /api.
- Shell network writes, imperfect vision guard and push-token rebinding: documented limitations, not newly established bugs.
- Blanket critical-vulnerability claims from dependency-audit counts: rejected. The selected Next finding is the applicable Server Actions advisory; no unsupported claim that this app enables use-cache or attacker-controlled next/og rendering.
- Broad monolith refactors and storage migrations: deferred; no concrete benefit justified their risk during this audit.
- Old attachment storage proposal as a mandatory architecture: rejected. Update the handoff docs to current code; Phase 4 being marked planned is not proof of a shipped API regression.
- Project-specific worker profile omissions in generic/template setup docs: lower priority and not selected; no deployment failure was demonstrated.
- Event/one-off schedule forms and reusable workflows: grounded future options but not selected here.
- Lost event between database reservation and remote append: remains an explicit limitation of 005, which does not add a durable outbox or claim exactly-once external effects.
- Full web attachment support: selected as deferred 008, gated behind lifecycle repair, with 007 as the immediate safe behavior.

## Advisor artifact checks

Before handing off, verify all eight plan files exist, their dependency links resolve, each is stamped 7d4d373, and this planning session changed only plans/. Do not run production schemas, upgrades or source-formatting commands to “validate” a written plan.

## Local execution result — 2026-11-02

Plans 001–007 are DONE; 008 remains deferred. Plan 004 was verified independently before 005. The final offline suite passes 1,204 tests, with typecheck and scoped lint/format checks passing. Each completed plan records its implementation evidence. At the local-verification checkpoint, changes were uncommitted on main and no production schema push or deployment had occurred. Signed-in browser/device verification remains a separate gate.

Final combined `pnpm build` also passed using the CI placeholder database URLs and disabled Sentry upload; the custom `.server/server.mjs` bundle was emitted (113.2 kB). Build log: `/tmp/krafty-final-build.log`.

## Release authorization — 2026-11-02

The owner requested "commit and deploy all" after local verification. Applied and read back only the three additive columns: `routines.last_run_id`, `routine_events.run_id`, and `chat_attachments.referenced_at`. Used `pnpm db:push` with a temporary filtered config/schema referencing the repository definitions; reviewed the exact three `ADD COLUMN` statements before confirming. Aborted the unfiltered preview, which included unrelated default/constraint normalization. No migration, backfill, drop or unrelated schema change was applied.

The release uses a commit on main, its GitHub-triggered Railway deployment, and the separately pinned Trigger.dev 4.7.4 deployment with profile `ai-teammates`. Final deployment identifiers and observed statuses are reported in the execution chat. Plan 008 stays deferred.
