# Plan 031 — Discard obsolete sidebar ordering after a server refresh

> Read the full plan, run the drift check, then work through the gates in order. Record results here and update only row 031 in `plans/README.md` unless the reviewer maintains the index.

## Status

- DONE · Finding #12 · P2 · Correctness · navigation
- Effort S (hours) · Change risk LOW · Confidence HIGH
- Dependencies — None
- Planned at commit `60b0698`, 2026-12-21 (America/Chicago)

## Drift check and Git workflow

Run first from the root of `ai-teammates`. Compare committed, staged, unstaged and new paths to the excerpts below. Expected changes from earlier work are acceptable only when the required behavior still holds. Preserve other sessions’ edits and existing index entries.

```sh
git status --short --branch
git diff --stat 60b0698..HEAD -- components/sidebar-reorderable-items.tsx tests/sidebar-reorderable-items.test.tsx plans/031-discard-stale-sidebar-order.md plans/README.md
git diff HEAD -- components/sidebar-reorderable-items.tsx tests/sidebar-reorderable-items.test.tsx
```

Stay on the current branch. Leave changes uncommitted. No branches, worktrees, stash, pushes, issues, releases, live checks, production database access or shared server restarts. Keep credentials and environment contents out of output.

## Why this matters

The sidebar retains an optimistic reorder under the original version. If another device restores the original order, the stale local version matches again. A JSDOM run showed B,A after the server returned A,B. This affects the mounted display even when the persisted order is correct.

## Current state

**`components/app-sidebar.tsx:202–206`** Pinned groups use the ordered IDs as a version. Conversations do the same at 232–235. Bot pins include timestamps at 163–165.

```tsx
                <SidebarReorderableItems
                  label="Pinned groups"
                  version={groups.map((chat) => chat.id).join(",")}
                  saveOrder={reorderPinnedGroups}
                  items={groups.map((chat) => {
```

**`components/sidebar-reorderable-items.tsx:45–53`** The version mismatch hides the old IDs temporarily.

```tsx
  const [local, setLocal] = useState(() => ({
    version,
    ids: items.map((item) => item.id),
  }))
  const order =
    local.version === version ? local.ids : items.map((item) => item.id)
  const orderRef = useRef(order)
  const beforeDrag = useRef<{ version: string; ids: string[] } | null>(null)
  const saving = useRef(false)
```

**`components/sidebar-reorderable-items.tsx:84–91`** Success leaves the optimistic version alive. The failure closure can also reapply an outdated snapshot.

```tsx
    saving.current = true
    setPending(true)
    try {
      await saveOrder(next)
      setAnnouncement("Order saved.")
    } catch {
      updateOrder(previous)
      setAnnouncement("Couldn't save order. Previous order restored.")
```

**`tests/sidebar-reorderable-items.test.tsx:170–179`** Reproduce using a focused keyboard move. The drag refresh test starts at 291.

```tsx
  const saved: string[][] = []
  const view = viewFor(async (ids) => {
    saved.push(ids)
  }, "list")
  const link = view.getByRole("link", { name: "Quill" })
  link.focus()
  fireEvent.keyDown(link, { altKey: true, key: "ArrowUp" })
  await waitFor(() => assert.deepEqual(saved, [["quill", "scout", "maker"]]))
  assert.deepEqual(order(view), ["Quill", "Scout", "Maker"])
  assert.equal(document.activeElement, link)
```

**`DESIGN.md:307`** Keep server persistence and real failure feedback.

```text
Pin/Unpin lives in the existing context menu and persists server-side. Pending and failure states belong to the real mutation; the gallery is not a client-only visual toggle. Account, integrations, usage, and billing remain in the footer.
```

## Scope

Edit only the following paths, plus this plan’s execution record and its index row.

- `components/sidebar-reorderable-items.tsx`
- `tests/sidebar-reorderable-items.test.tsx`

**Out of scope** — No forced remount, server revision field, network polling, unconditional reset on a new items array, changes to saved pin APIs or coupling group pins to bot pins.

## Conventions and tools

Use the existing pnpm 10 workspace and strict TypeScript. Target Node 24. Use installed dependencies without reinstalling. Read `node_modules/next/dist/docs/01-app/01-getting-started/05-server-and-client-components.md` before coding.

Use `node:test` and `node:assert/strict` with the existing tsx runner. No environment file, real messages, external providers or spent credits. In database tests start `startTestDatabase()` in before(), then dynamically import the database and services. Stop it in after(). Scope every query by the authenticated owner. In component tests load the DOM helper first, or retain the existing avatar-motion helper which loads it. Keep compact shared controls, visible keyboard focus, reduced motion and phone-width layouts per DESIGN.md.

## Commands and expected results

| Purpose | Command | Success |
|---|---|---|
| Toolchain | `pnpm --version && node --version` | Both available |
| Focused | `pnpm exec tsx --test tests/sidebar-reorderable-items.test.tsx tests/sidebar-order.test.ts tests/api-v1-tenancy.test.ts` | Exit 0 after the fix |
| Lint | `pnpm exec eslint components/sidebar-reorderable-items.tsx tests/sidebar-reorderable-items.test.tsx` | Exit 0 |
| Format | `pnpm exec prettier --check components/sidebar-reorderable-items.tsx tests/sidebar-reorderable-items.test.tsx` | All edited TypeScript passes |
| Type check | `pnpm typecheck --incremental false` | Exit 0 |
| Offline suite | `pnpm test` | Zero failures |
| CI build | `pnpm build` | Next.js and custom server bundle both succeed on Node 24 |

Limit formatting to files this plan actually changes. CI builds use placeholder configuration. Report the build separately if it was not run locally. An expected failing regression below is a baseline observation, never a passing final gate.

## Steps

### 1. Reproduce a repeated version

- In `tests/sidebar-reorderable-items.test.tsx` use the existing viewFor, order, waitFor and keyboard pattern. Render two items with a version derived from their IDs.
- Move A after B, wait until aria-busy is false, rerender B,A as the acknowledgement, then A,B as the next server update. Assert A,B, preserved link focus and exactly one save. Keep the same component instance.

**Verify** — `pnpm exec tsx --test tests/sidebar-reorderable-items.test.tsx`

The last order is incorrectly B,A on the baseline.

### 2. Retire local edits after a changed version

- In `components/sidebar-reorderable-items.tsx` replace the dormant version fallback with an explicit current server version and optional optimistic IDs.
- On a new version, adopt the incoming IDs and permanently invalidate the previous override. Prefer a guarded same-component state adjustment before children render.
- Preserve the original pending behavior on identical-version rerenders. Keep orderRef and beforeDrag aligned with the rendered order. Do not remount the group or items by version.

**Verify** — `pnpm exec tsx --test tests/sidebar-reorderable-items.test.tsx tests/sidebar-order.test.ts`

The repeated version test, current drag tests and existing focus checks pass.

### 3. Ignore stale completions

- Give each save a local generation tied to its originating version transition. On a newer server update invalidate the old transition even if its string value later repeats.
- A late rejection must never restore older IDs or announce an inaccurate rollback. Retain rollback, pending exclusion and announcements for a current failure.
- In tests resolve and reject a deferred save after refresh and after a remove/re-add, then perform a fresh keyboard move.

**Verify** — `pnpm exec tsx --test tests/sidebar-reorderable-items.test.tsx tests/api-v1-tenancy.test.ts`

Stale completions do not replace refreshed items or save again. Current failures roll back once. Pin independence and tenancy remain green.

## Test plan

- Run a grid and list case including Alt+End or arrows, a focus assertion, same-version rerender while pending, changed membership, stale success and failure, and a second reorder using the refreshed reference.
- Preserve drag cancellation, reduced motion, aria-busy, the live region and normal link clicks.

## Done criteria

- [x] `pnpm exec tsx --test tests/sidebar-reorderable-items.test.tsx tests/sidebar-order.test.ts tests/api-v1-tenancy.test.ts` exits 0 with the new assertions active.
- [x] Scoped ESLint and Prettier checks above exit 0.
- [x] `pnpm typecheck --incremental false` and `pnpm test` exit 0. Record totals and any separate CI build result.
- [x] `git diff --check -- components/sidebar-reorderable-items.tsx tests/sidebar-reorderable-items.test.tsx` exits 0. Compare `git status --short` with the initial inventory to verify all new edits are in scope.
- [x] Record verification below, then mark row 031 DONE in `plans/README.md`. Keep release status separate.

## STOP conditions

Stop if the fix needs an authoritative server generation unavailable in props. Do not invent timestamps or lose focus to refresh state.

Stop and report conflicting drift, a failed gate that persists after a reasonable correction, or a required edit beyond scope. Record the failing command and the smallest unresolved decision. Never discard another session’s work.

## Maintenance and release

An ordered ID string can repeat. Local work belongs to one transition, and obsolete save callbacks must never regain authority.

Railway only. No native update or data rewrite.

## Execution record

Verified locally on main at `60b0698` plus the uncommitted queue. 50 focused tests and 1482 full-suite tests passed. Scoped ESLint, Prettier, non-incremental type checking and diff checks passed. The combined local Node 24 production build passed with CI placeholders. Hosted CI and release checks remain pending.
