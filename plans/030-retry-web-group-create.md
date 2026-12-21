# Plan 030 — Reuse the web group request ID after a lost response

> Read the full plan, run the drift check, then work through the gates in order. Record results here and update only row 030 in `plans/README.md` unless the reviewer maintains the index.

## Status

- DONE · Finding #11 · P2 · Correctness · idempotency
- Effort S (hours) · Change risk LOW · Confidence HIGH
- Dependencies — None
- Planned at commit `60b0698`, 2026-12-21 (America/Chicago)

## Drift check and Git workflow

Run first from the root of `ai-teammates`. Compare committed, staged, unstaged and new paths to the excerpts below. Expected changes from earlier work are acceptable only when the required behavior still holds. Preserve other sessions’ edits and existing index entries.

```sh
git status --short --branch
git diff --stat 60b0698..HEAD -- components/group-chat-dialog.tsx actions/chat.ts lib/group-create-request.ts tests/group-create-request.test.ts tests/api-v1-tenancy.test.ts plans/030-retry-web-group-create.md plans/README.md
git diff HEAD -- components/group-chat-dialog.tsx actions/chat.ts lib/group-create-request.ts tests/group-create-request.test.ts tests/api-v1-tenancy.test.ts
```

Stay on the current branch. Leave changes uncommitted. No branches, worktrees, stash, pushes, issues, releases, live checks, production database access or shared server restarts. Keep credentials and environment contents out of output.

## Why this matters

The web dialog tells the owner to retry a failed submission. If the first response was lost after commit, an identical second submission creates another group. The service already implements an owner-scoped keyed create and preserves subsequent roster edits. Supply that key throughout the same web intent.

## Current state

**`components/group-chat-dialog.tsx:160–169`** The create path sends only form values. The edit path is distinct.

```tsx
      if (chat) {
        const updated = await updateGroupChat(chat.id, values)
        toast.add({ type: "success", title: `${updated.name} is updated` })
        onSaved()
      } else {
        const created = await createGroupChat(values)
        toast.add({ type: "success", title: `${created.name} is ready` })
        onSaved()
        router.push(`/chats/${created.id}`)
      }
```

**`actions/chat.ts:149–154`** Authentication and sidebar revalidation stay in the action.

```ts
export async function createGroupChat(values: GroupChatInsert) {
  const { userId } = await caller()
  const chat = await service.createGroupChat(userId, values)
  revalidatePath("/", "layout")
  return chat
}
```

**`services/chats.ts:570–576`** The existing service derives a stable ID only with a key. lib/teammates.ts lines 149–152 default to a fresh ID.

```ts
  const chat = await provisionGroup(
    userId,
    values,
    requestId === undefined
      ? undefined
      : `chat_${teamOperationId(userId, "group-chat", requestId)}`
  )
```

**`components/create-bot-button.tsx:33–39`** Match the web bot form’s key retention and release on success at line 66.

```tsx
      if (!checkPlan("bots")) return
      const requestKey = JSON.stringify([selectedPresetId, fantasyMode])
      const requestId = requests.current.get(requestKey) ?? nanoid()
      requests.current.set(requestKey, requestId)
      const result = await createBot({
        requestId,
        presetId: selectedPresetId,
```

**`app/api/v1/chats/route.ts:15–22`** Reuse requestIdSchema from services/bots.ts on the server. Keep this API unchanged.

```ts
const createSchema = groupChatInsertSchema.extend({
  requestId: requestIdSchema,
})

// Creates a group chat. Direct chats come with their bot (POST /bots).
export const POST = apiRoute(async ({ userId }, request) => {
  const { requestId, ...values } = createSchema.parse(await readJson(request))
  const created = await createGroupChat(userId, values, requestId)
```

**`tests/api-v1-tenancy.test.ts:499–505`** Use the existing paid-team fixture.

```ts
test("a group create retry keeps the first name and eight members", async () => {
  const owner = "group_retry"
  const ids = await paidTeam(owner, 9)
  const original = { name: "First", botIds: ids.slice(0, 8) }
  const changed = { name: "Second", botIds: ids.slice(1) }
  const first = await chats.createGroupChat(owner, original, "request")
  const group = await chats.findChat(owner, first.id)
```

## Scope

Edit only the following paths, plus this plan’s execution record and its index row.

- `components/group-chat-dialog.tsx`
- `actions/chat.ts`
- `lib/group-create-request.ts` (create)
- `tests/group-create-request.test.ts` (create)
- `tests/api-v1-tenancy.test.ts`

**Out of scope** — No changes to the native payload, unkeyed internal callers, membership insert rules, name-based global deduplication, paid-plan gating or sidebar ordering.

## Conventions and tools

Use the existing pnpm 10 workspace and strict TypeScript. Target Node 24. Use installed dependencies without reinstalling. Read `node_modules/next/dist/docs/01-app/01-getting-started/05-server-and-client-components.md` before coding. Also read `07-mutating-data.md` in that directory. Keep actions thin and authenticate on the server. Return expected web errors as typed data.

Use `node:test` and `node:assert/strict` with the existing tsx runner. No environment file, real messages, external providers or spent credits. In database tests start `startTestDatabase()` in before(), then dynamically import the database and services. Stop it in after(). Scope every query by the authenticated owner. In component tests load the DOM helper first, or retain the existing avatar-motion helper which loads it. Keep compact shared controls, visible keyboard focus, reduced motion and phone-width layouts per DESIGN.md.

## Commands and expected results

| Purpose | Command | Success |
|---|---|---|
| Toolchain | `pnpm --version && node --version` | Both available |
| Focused | `pnpm exec tsx --test tests/group-create-request.test.ts tests/api-v1-tenancy.test.ts` | Exit 0 after the fix |
| Lint | `pnpm exec eslint components/group-chat-dialog.tsx actions/chat.ts lib/group-create-request.ts tests/group-create-request.test.ts tests/api-v1-tenancy.test.ts` | Exit 0 |
| Format | `pnpm exec prettier --check components/group-chat-dialog.tsx actions/chat.ts lib/group-create-request.ts tests/group-create-request.test.ts tests/api-v1-tenancy.test.ts` | All edited TypeScript passes |
| Type check | `pnpm typecheck --incremental false` | Exit 0 |
| Offline suite | `pnpm test` | Zero failures |
| CI build | `pnpm build` | Next.js and custom server bundle both succeed on Node 24 |

Limit formatting to files this plan actually changes. CI builds use placeholder configuration. Report the build separately if it was not run locally. An expected failing regression below is a baseline observation, never a passing final gate.

## Steps

### 1. Describe one create intent

- Add a small typed helper in `lib/group-create-request.ts` for the client’s in-memory pending intent. Wrap the submit callback in the helper so tests drive the same request and failure lifecycle as the form.
- Use parsed name and ordered botIds as the fingerprint. Reuse the key after a rejected identical submit. Changed input, a completed intent and an explicitly closed and reopened dialog start a new intent.
- Use nanoid, never an account identifier or durable browser storage. Test deterministically in `tests/group-create-request.test.ts` with a fake ID factory and a save that commits then rejects.

**Verify** — `pnpm exec tsx --test tests/group-create-request.test.ts`

A retry delivers the same key twice, concurrent identical submits make one call, and a distinct intent gets a different key.

### 2. Pass the key through the web boundary

- In `components/group-chat-dialog.tsx` hold the helper per create dialog instance in a ref. Guard simultaneous submits including Enter, retain on failure and clear after success or explicit dismissal.
- Keep router navigation and form errors. Require the request ID in `actions/chat.ts` createGroupChat, validate it with requestIdSchema, obtain the owner from caller and pass it as the third service argument.
- Keep groupChatInsertSchema validation in provisionGroup. Avoid importing server modules into the client. Leave updateGroupChat unchanged.

**Verify** — `pnpm exec tsx --test tests/group-create-request.test.ts tests/api-v1-tenancy.test.ts`

Existing group retry, roster, owner and pin tests pass. pnpm typecheck --incremental false exits 0 with the required action argument.

### 3. Exercise the real retry boundary

- In `tests/api-v1-tenancy.test.ts` drive the production intent helper with a fake submit callback that calls the real service, loses its first response and succeeds on retry.
- Count owner-scoped group rows and memberships. Edit the roster between attempts to verify the retry preserves the edit. Check a fresh intentional create with the same values creates a separate group.
- Keep existing cross-owner and duplicate member protections.

**Verify** — `pnpm exec tsx --test tests/api-v1-tenancy.test.ts tests/group-create-request.test.ts`

One group survives the ambiguous retry. A separate intentional create yields two groups and unchanged original membership.

## Test plan

- Include invalid IDs, changed names, reordered or changed members, failed saves, double submission, dismissal and success reset. Verify IDs match requestIdSchema.
- Exercise the production callback’s argument ordering and ensure the update path never invokes create. Use fake routing or the helper seam without contacting Clerk.

## Done criteria

- [x] `pnpm exec tsx --test tests/group-create-request.test.ts tests/api-v1-tenancy.test.ts` exits 0 with the new assertions active.
- [x] Scoped ESLint and Prettier checks above exit 0.
- [x] `pnpm typecheck --incremental false` and `pnpm test` exit 0. Record totals and any separate CI build result.
- [x] `git diff --check -- components/group-chat-dialog.tsx actions/chat.ts lib/group-create-request.ts tests/group-create-request.test.ts tests/api-v1-tenancy.test.ts` exits 0. Compare `git status --short` with the initial inventory to verify all new edits are in scope.
- [x] Record verification below, then mark row 030 DONE in `plans/README.md`. Keep release status separate.

## STOP conditions

Stop if another web action caller cannot provide a key, if the helper would survive account changes, or if an edit can be routed through create.

Stop and report conflicting drift, a failed gate that persists after a reasonable correction, or a required edit beyond scope. Record the failing command and the smallest unresolved decision. Never discard another session’s work.

## Maintenance and release

Scope the key to an unresolved intent. Identical group names are allowed. A page reload ends this in-memory retry scope.

Railway only. No worker or native contract change.

## Execution record

Verified locally on main at `60b0698` plus the uncommitted queue. 33 focused tests and 1478 full-suite tests passed. Scoped ESLint, Prettier, non-incremental type checking and diff checks passed. The combined local Node 24 production build passed with CI placeholders. Hosted CI and release checks remain pending. A lazy per-form state initializer holds the request helper because ESLint rejected passing ref access through React Hook Form. The form unmounts on dismissal and is keyed by account and chat.
