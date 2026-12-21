# Plan 023 — Preserve concurrent For You app opt-outs

> Read the full plan, run the drift check, then work through the gates in order. Record results here and update only row 023 in `plans/README.md` unless the reviewer maintains the index.

## Status

- DONE · Finding #4 · P1 · Privacy · concurrency
- Effort S (hours) · Change risk MED · Confidence HIGH
- Dependencies — None
- Planned at commit `60b0698`, 2026-12-21 (America/Chicago)

## Drift check and Git workflow

Run first from the root of `ai-teammates`. Compare committed, staged, unstaged and new paths to the excerpts below. Expected changes from earlier work are acceptable only when the required behavior still holds. Preserve other sessions’ edits and existing index entries.

```sh
git status --short --branch
git diff --stat 60b0698..HEAD -- services/for-you.ts tests/autonomy-tenancy.test.ts plans/023-serialize-suggestion-preferences.md plans/README.md
git diff HEAD -- services/for-you.ts tests/autonomy-tenancy.test.ts
```

Stay on the current branch. Leave changes uncommitted. No branches, worktrees, stash, pushes, issues, releases, live checks, production database access or shared server restarts. Keep credentials and environment contents out of output.

## Why this matters

Two transactions can read the same preferences, edit different apps and replace the whole object. Both requests may succeed while one hidden app becomes eligible for a later scan. The same race exists on the first write when no settings row exists.

## Current state

**`services/for-you.ts:647–655`** setAppSuggestions reads a snapshot and edits one toolkit.

```ts
  await db.transaction(async (tx) => {
    const row = await tx.query.userSettings.findFirst({
      where: eq(userSettings.userId, userId),
      columns: { appPreferences: true },
    })
    const preferences: AppPreferences = { ...row?.appPreferences }
    const next = { ...preferences[slug] }
    if (proactive) delete next.proactive
    else next.proactive = false
```

**`services/for-you.ts:658–664`** The conflict update replaces the whole object. Keep deletion of new cards at 665–674 in this transaction.

```ts
    await tx
      .insert(userSettings)
      .values({ userId, appPreferences: preferences })
      .onConflictDoUpdate({
        target: userSettings.userId,
        set: { appPreferences: preferences, updatedAt: new Date() },
      })
```

**`services/for-you.ts:351–355`** runScan excludes hidden sources before provider reads.

```ts
  const hidden = hiddenApps(preferences)
  const accounts = connected.filter(
    (account) => !hidden.includes(account.toolkit)
  )
  if (!accounts.length) return { reason: "no-apps" as const }
```

**`db/schema.ts:622–626`** The preference object can be null. The primary key at 609 is the account ID.

```ts
  // Null means every connected app
  suggestionApps: text().array(),
  // Per toolkit; `proactive: false` keeps For you away from the app
  appPreferences: jsonb().$type<AppPreferences>(),
  behavior: jsonb().$type<BehaviorAggregate>(),
```

**`lib/routines.ts:1111–1121`** Match this Drizzle transaction and row-lock pattern, scoped to the settings owner.

```ts
  const admission = await db.transaction(async (tx) => {
    const [routine] = await tx
      .select()
      .from(routines)
      .where(
        and(
          eq(routines.triggerId, event.triggerId),
          eq(routines.userId, event.userId)
        )
      )
      .for("update")
```

**`tests/autonomy-tenancy.test.ts:353–360`** This existing test exercises a single app sequentially.

```ts
  await forYou.setAppSuggestions(B, "gmail", false)
  assert.deepEqual((await forYou.getForYou(A)).hiddenApps, [])
  assert.ok(
    (await forYou.getForYou(A)).items.some((entry) => entry.id === "fy_a_gmail")
  )
  assert.deepEqual((await forYou.getForYou(B)).hiddenApps, ["gmail"])
  await forYou.setAppSuggestions(B, "gmail", true)
  assert.deepEqual((await forYou.getForYou(B)).hiddenApps, [])
```

## Scope

Edit only the following paths, plus this plan’s execution record and its index row.

- `services/for-you.ts`
- `tests/autonomy-tenancy.test.ts`

**Out of scope** — No changes to existing scans already in flight, mobile opt-in UI, app authorization, other settings writers, schema, database infrastructure or the real database.

## Conventions and tools

Use the existing pnpm 10 workspace and strict TypeScript. Target Node 24. Use installed dependencies without reinstalling. Read `node_modules/next/dist/docs/01-app/01-getting-started/02-project-structure.md` before coding.

Use `node:test` and `node:assert/strict` with the existing tsx runner. No environment file, real messages, external providers or spent credits. In database tests start `startTestDatabase()` in before(), then dynamically import the database and services. Stop it in after(). Scope every query by the authenticated owner.

## Commands and expected results

| Purpose | Command | Success |
|---|---|---|
| Toolchain | `pnpm --version && node --version` | Both available |
| Focused | `pnpm exec tsx --test tests/autonomy-tenancy.test.ts tests/for-you.test.ts tests/for-you-ranking.test.ts` | Exit 0 after the fix |
| Lint | `pnpm exec eslint services/for-you.ts tests/autonomy-tenancy.test.ts` | Exit 0 |
| Format | `pnpm exec prettier --check services/for-you.ts tests/autonomy-tenancy.test.ts` | All edited TypeScript passes |
| Type check | `pnpm typecheck --incremental false` | Exit 0 |
| Offline suite | `pnpm test` | Zero failures |
| CI build | `pnpm build` | Next.js and custom server bundle both succeed on Node 24 |

Limit formatting to files this plan actually changes. CI builds use placeholder configuration. Report the build separately if it was not run locally. An expected failing regression below is a baseline observation, never a passing final gate.

## Steps

### 1. Add competing preference cases

- In `tests/autonomy-tenancy.test.ts` seed separate users for missing-row and existing-row cases. Submit two distinct toolkit opt-outs together.
- Assert both persist, re-enable one, and verify the other, unrelated settings and another owner are untouched. Include visible and already acted-on cards. Use the existing dynamic imports and local data.

**Verify** — `pnpm exec tsx --test tests/autonomy-tenancy.test.ts`

The single-connection fixture may pass even on the old code. Confirm both new cases execute and record that serialization limitation.

### 2. Lock before reading

- In `services/for-you.ts` setAppSuggestions first insert the owner’s default userSettings row with onConflictDoNothing targeting userId.
- Then use tx.select of appPreferences scoped by that owner with for update, checking the row exists.
- Compute the existing immutable per-toolkit edit against the locked data and update only appPreferences and updatedAt on that owner.
- Preserve null handling, deletion of an empty toolkit preference, slug validation and same-transaction removal of only new cards. No provider calls inside the lock.

**Verify** — `pnpm exec tsx --test tests/autonomy-tenancy.test.ts tests/for-you.test.ts`

Both suites pass. Two hidden apps survive and one can be restored independently.

### 3. Check the database ordering explicitly

- Use the transaction client checked out from the local test pool in the tenancy test to capture statement shapes for this call only, delegating to the original query implementation and restoring the observer.
- Assert INSERT ON CONFLICT DO NOTHING precedes SELECT FOR UPDATE, then owner-scoped UPDATE and COMMIT on the transaction. Check both initial states. Record statement types only, never parameters.
- Add a forced failure of the card deletion to prove preferences roll back too.

**Verify** — `pnpm exec tsx --test tests/autonomy-tenancy.test.ts`

Order and rollback assertions pass. This checks the locking protocol without claiming independent PostgreSQL contention.

## Test plan

- Verify the saved preference and returned hiddenApps for both accounts. Confirm the proactive default is restored by removing the key, with no loss of neighboring entries.
- Use only tests/helpers/test-db.ts. Its single application connection serializes promises. A real independent-connection contention run is separate release QA.

## Done criteria

- [x] `pnpm exec tsx --test tests/autonomy-tenancy.test.ts tests/for-you.test.ts tests/for-you-ranking.test.ts` exits 0 with the new assertions active.
- [x] Scoped ESLint and Prettier checks above exit 0.
- [x] `pnpm typecheck --incremental false` and `pnpm test` exit 0. Record totals and any separate CI build result.
- [x] `git diff --check -- services/for-you.ts tests/autonomy-tenancy.test.ts` exits 0. Compare `git status --short` with the initial inventory to verify all new edits are in scope.
- [x] Record verification below, then mark row 023 DONE in `plans/README.md`. Keep release status separate.

## STOP conditions

Stop if a second writer of appPreferences bypasses this protocol, or an observer would require printing SQL parameters or modifying global test infrastructure.

Stop and report conflicting drift, a failed gate that persists after a reasonable correction, or a required edit beyond scope. Record the failing command and the smallest unresolved decision. Never discard another session’s work.

## Maintenance and release

Future preferences must participate in the same lock and preserve other keys. In a production review check that new scans still filter accounts before reading providers.

Railway only for this service change.

## Execution record

Verified locally on main at `60b0698` plus the uncommitted queue. 33 focused tests and 1463 full-suite tests passed. Scoped ESLint, Prettier, non-incremental type checking and diff checks passed. The combined local Node 24 production build passed with CI placeholders. Hosted CI and release checks remain pending. PGlite verifies SQL ordering and rollback on one application connection. Independent PostgreSQL contention remains untested.
