# Plan 013 — Resume approvals with the originating routine’s history

> Read the whole plan before editing. Run each check in order from the root of ai-teammates. Stop and report any unexpected result. Update only your row in the current section of plans/README.md and the execution record here.

## Status

- DONE · Finding #4 · P1 · correctness
- Effort M (about a day) · Risk MED · Confidence HIGH
- Depends on no other plan. Apply after 011 in the requested sequence. Preserve its follow-up guard.
- Planned at commit `0c938e4`, 2026-12-20 (America/Chicago)

## Drift check and Git workflow

Run these first. Compare the excerpts with the current files including uncommitted work. Expect no unexplained changes in scope. Earlier planned edits outside these excerpts and other index rows are fine. Preserve everyone's work. Stop on conflicting edits or changed assumptions.

```sh
git status --short --branch
git diff --stat 0c938e4..HEAD -- lib/routine-history.ts lib/routine-policy.ts lib/approvals.ts trigger/chat.ts tests/routine-history.test.ts tests/approval-execution.test.ts plans/013-bind-routine-history-to-run.md plans/README.md
git diff HEAD -- lib/routine-history.ts lib/routine-policy.ts lib/approvals.ts trigger/chat.ts tests/routine-history.test.ts tests/approval-execution.test.ts
```

Stay on the current branch. Leave changes uncommitted. No branching, worktrees, stashing, pushes, releases or external issues. Never print credentials, read environment files into output, change a shared service or use a production database.

## Why this matters

A scheduled run A can wait for approval while run B starts in the same chat. Given A, B and a decision for A, the current selector returned B plus the decision in an offline check. The ledger and outcome still refer to A. This is a model-context error. The stored approved action has its own execution checks.

## Current state and conventions

**`trigger/chat.ts:437-440,1355-1366`** The worker has IDs on turn start and resolves the decision owner, then drops the origin when selecting history.

```ts
      const latest = uiMessages.findLast((message) => message.role === "user")
      if (!latest) throw new Error("No task to delegate")
      turnModelUsage.messageId = latest.id
      turnModelUsage.originMessageId = rootMessageId(latest.id)
// …
      const decidedId = /^approval_(.+)_(?:approve|always|deny)$/.exec(
        rootMessageId(turnModelUsage.messageId)
      )?.[1]
      if (decidedId)
        turnModelUsage.originMessageId =
          (await approvalOrigin(row.userId, decidedId)) ??
          turnModelUsage.originMessageId
      // A routine's turns see only their own run, so each run costs about
      // the same however long the chat gets (lib/routine-history.ts)
      const routineRun = parseRoutineRunIdentity(turnModelUsage.originMessageId)
        ? routineRunHistory(messages)
        : undefined
```

**`lib/routine-history.ts:22-29,40`** The last textual prefix wins.

```ts
export function routineRunHistory(messages: ModelMessage[]) {
  const start = messages.findLastIndex(
    (message) =>
      message.role === "user" && text(message).startsWith(ROUTINE_RUN_PREFIX)
  )
  if (start <= 0) return { messages, previousReport: undefined }
  // The last thing said before this run: the end of the previous reply
  let previousReport: string | undefined
// …
  return { messages: messages.slice(start), previousReport }
```

**`lib/approvals.ts:447-453`** Approval origin is stored server-side.

```ts
export async function approvalOrigin(userId: string, approvalId: string) {
  const [row] = await db
    .select({ originMessageId: approvals.originMessageId })
    .from(approvals)
    .where(and(eq(approvals.id, approvalId), eq(approvals.userId, userId)))
  return row?.originMessageId ?? undefined
}
```

**`tests/routine-history.test.ts:110-125`** Use the existing SDK harness to capture both lanes.

```ts
  const storage = memoryTranscriptStorage()
  // As trigger/chat.ts does: only a routine run's turns are trimmed
  let routineTurn = false
  const agent = chat.agent({
    id: "routine-history-test",
    storage,
    onTurnStart: ({ uiMessages }) => {
      routineTurn = !!uiMessages
        .findLast((message) => message.role === "user")
        ?.id.startsWith("routine_")
    },
    run: async ({ messages, signal, streamText }) =>
      streamText({
        model,
        messages: routineTurn ? routineRunHistory(messages).messages : messages,
        abortSignal: signal,
```

`docs/autonomy.md:61` requires “only the run itself” and the reply immediately before the original run. The SDK supplies UI messages with IDs in onTurnStart and converted ModelMessage[] in run. `node_modules/@trigger.dev/sdk/dist/esm/v3/ai.js:50–60` converts with the resolved tools, ignores incomplete calls and handles steering. Reuse these model messages. Do not assume a UI assistant message converts to one model message.

## Scope

Only edit the files below, this plan's execution record and your index row. Create only files marked new.

- `lib/routine-history.ts`
- `lib/routine-policy.ts`
- `lib/approvals.ts`
- `trigger/chat.ts`
- `tests/routine-history.test.ts`
- `tests/approval-execution.test.ts`

Keep out of scope — Approval claim/execute rules, authorization, batch semantics, billing, follow-up policy, raw transcript storage, sealed input, model conversion, attachment validation and general chat compaction. The only permitted lib/routine-policy.ts edit is the obsolete prefix comment around line 595. No schema changes, migrations, new packages or mobile edits.

## Commands and constraints

Use the existing pnpm installation and lockfile. CI runs Node 24. Check tool availability with `pnpm --version` and `node --version`. Do not reinstall dependencies. Read the applicable installed Next.js 16 guide under `node_modules/next/dist/docs/01-app/01-getting-started/` before coding (02-project-structure.md). Use strict TypeScript and match the existing style.

Before editing `trigger/chat.ts`, load the repository's `trigger-authoring-chat-agent` skill. Keep the managed streamText, tool declarations, transcript storage, message IDs, session checks and endRun lifecycle intact. Worker imports must stay independent of Next.js, Clerk's Next integration and Sentry's Next SDK. Read `docs/autonomy.md` before changing routine, approval or activity behavior.

Use `node:test` and `node:assert/strict` under tsx. Keep all tests offline. Use injected fakes and restore mocks after each test.

| Gate | Command | Expected |
|---|---|---|
| Focused | `pnpm exec tsx --test tests/routine-history.test.ts tests/approval-execution.test.ts tests/chat-agent-sealing.test.ts tests/chat-attachments.test.ts` | Exit 0 after implementation |
| Lint | `pnpm exec eslint lib/routine-history.ts lib/routine-policy.ts lib/approvals.ts trigger/chat.ts tests/routine-history.test.ts tests/approval-execution.test.ts` | Exit 0 |
| Format | `pnpm exec prettier --check lib/routine-history.ts lib/routine-policy.ts lib/approvals.ts trigger/chat.ts tests/routine-history.test.ts tests/approval-execution.test.ts` | Exit 0 for edited files |
| Typecheck | `pnpm typecheck --incremental false` | Exit 0 |
| Offline suite | `pnpm test` | Exit 0, no failures |
| Build | `pnpm build` | CI only for this scope. Exit 0 with Next and the custom server bundle. Do not start a second server. |

## Steps

### 1. Prove the failure and inspect alignment

Extend the existing mockChatAgent harness with two distinct valid run IDs in the same chat and a delayed decision with a fake server-resolved origin A. Capture the roles and IDs of UI user messages and the order of prepared model user messages. Assert the captured final prompt includes A and its decision but excludes B and B's tools. Keep the next ordinary message and verify its full transcript. Repeat with identical run text and distinct outputs.

Run `pnpm exec tsx --test tests/routine-history.test.ts`. Expect the delayed-origin assertion to fail. Confirm one user boundary per UI user in these fixtures, including when a tool expands into several model messages.

### 2. Implement a pure turn selector

In lib/routine-history.ts accept the server-resolved origin ID, current message ID, ordered message IDs for entries whose role is user with resolved root identities and the prepared model array. Group each model user entry with all following assistant and tool messages before the next user. Verify alignment, current ID and a unique origin boundary. Select the exact origin block and subsequent blocks belonging to that origin through the current decision, including continue_ roots. Exclude every intervening unrelated user, run and its results. Use the existing previous-report extraction only immediately before the original start and retain its 3,000-character cap. Never fall back to the last matching text or full chat for an unresolvable routine. Return an explicit unavailable outcome for missing, ambiguous or misaligned history. Keep prompt wording stable, retire obsolete prefix matching and update its comment and tests.

Run `pnpm exec tsx --test tests/routine-history.test.ts`. Expect pure cases and the SDK harness to pass using the new selector, including an unrelated user typing the old prefix.

### 3. Bind the worker and approval reads

At onTurnStart snapshot the ordered message IDs for entries whose role is user into turn-local state and clear them at every reset. In run keep the existing current approvalOrigin lookup. For a resolved routine, use rootMessageId for continuations and parseRoutineRunIdentity for runs. For intervening approval IDs after the original run, resolve their roots in one owner- and chat-scoped query in lib/approvals.ts, returning only IDs and originMessageId. Skip the query when empty, deduplicate IDs and never trust text or clientData for the mapping. Pass that metadata to the selector before hydrateChatAttachments. For unavailable history stop the routine turn with a generic recoverable error before model or tool use. Do not re-run the approval. Leave ordinary turns on their current path. Keep the exact origin for recording outcomes and spend.

Run `pnpm exec tsx --test tests/routine-history.test.ts tests/approval-execution.test.ts`. Expect the prompt assertions and owner isolation cases green. No live dispatch.

### 4. Check replay integrity

Exercise both decisions and continuation-of-decision fixtures, including a previous approval belonging to A and one belonging to B. Preserve every selected tool-call/result pair, current attachment processing and the stored transcript. Run the full focused set.

Run `pnpm exec tsx --test tests/routine-history.test.ts tests/approval-execution.test.ts tests/chat-agent-sealing.test.ts tests/chat-attachments.test.ts`. Expect exit 0 with all selected tests passing.

## Test plan

Cover a first run, second run, A → B → approve A, a denied approval, identical titles and prompts, continuation after approval, unrelated user prose, missing/duplicate roots, mismatched model/user counts and an ordinary subsequent user turn. In tests/approval-execution.test.ts mirror the ownership check at lines 453–454 for mixed IDs, another chat of the owner and another owner. Assertions must inspect actual model input and saved message IDs, never just the selector's length.

## Done criteria

- [x] All local gates above exit 0, including the focused check. Record the commands, actual counts and any CI-only checks left to run.
- [x] The SDK regression contains only A's relevant blocks and the permitted previous report. B remains in the stored transcript. Missing context produces no model call and no approval replay.
- [x] `git diff --check` exits 0 for your changes. Compare `git status --short` with the initial snapshot, including untracked files. Only the permitted paths changed in this task.
- [x] Add evidence under Execution record and set the matching index row to DONE after local checks pass. If blocked, mark BLOCKED with the reason. Track live release separately.

## STOP conditions

Stop if steering, SDK conversion or compaction makes user boundary order unreliable in the installed runtime, or if exact binding would require rewriting shared transcripts. Do not use textual similarity, raw UI array offsets, or a second generic tool conversion as substitutes.

## Maintenance and release

Keep an SDK-level regression for every upgrade. The helper should operate in linear time and preserve model blocks intact. A new kind of server wake must define how it maps back to an origin.

A production release needs a separate Trigger.dev worker deployment. A main push deploys Railway automatically. Report this to the owner and leave release actions for explicit authorization.

## Execution record

Local verification complete on Node 26.3.0. Both delayed-approval cases previously selected the later run. The SDK harness now retains the original tool pairs, excludes intervening runs and preserves the stored transcript. Missing history stops before model or tool use. Approval lookups check both owner and chat.

- `pnpm exec tsx --test tests/routine-history.test.ts tests/approval-execution.test.ts tests/chat-agent-sealing.test.ts tests/chat-attachments.test.ts` passed (48 tests).
- Scoped ESLint and Prettier checks passed on the changed TypeScript files.
- `pnpm typecheck --incremental false` passed. `pnpm exec tsx --test --test-concurrency=3 tests/*.test.ts tests/*.test.tsx components/landing/bot/*.test.ts` (the pnpm test file set with bounded concurrency) passed (1428 tests, zero failures) in an isolated copy of the cumulative source at this step.
- `git diff --check` passed. The production build remains a CI check. No deployment or live provider verification was performed.
