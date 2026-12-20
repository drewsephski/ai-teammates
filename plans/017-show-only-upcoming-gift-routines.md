# Plan 017 — Offer gift scheduling only for upcoming routines

> Read the whole plan before editing. Run each check in order from the root of ai-teammates. Stop and report any unexpected result. Update only your row in the current section of plans/README.md and the execution record here.

## Status

- DONE · Finding #9 · P2 · correctness and UX
- Effort S (hours) · Risk MED · Confidence HIGH
- Depends on no other plan. Coordinate with 012 before execution. Preserve its capacity and replay tests. Finish before 018 touches gift fixtures.
- Planned at commit `0c938e4`, 2026-12-20 (America/Chicago)

## Drift check and Git workflow

Run these first. Compare the excerpts with the current files including uncommitted work. Expect no unexplained changes in scope. Earlier planned edits outside these excerpts and other index rows are fine. Preserve everyone's work. Stop on conflicting edits or changed assumptions.

```sh
git status --short --branch
git diff --stat 0c938e4..HEAD -- lib/routine-policy.ts lib/gift-policy.ts services/gifts.ts components/gift/gift-content.tsx tests/gifts.test.ts tests/gift-demo.test.tsx tests/routine-policy.test.ts plans/017-show-only-upcoming-gift-routines.md plans/README.md
git diff HEAD -- lib/routine-policy.ts lib/gift-policy.ts services/gifts.ts components/gift/gift-content.tsx tests/gifts.test.ts tests/gift-demo.test.tsx tests/routine-policy.test.ts
```

Stay on the current branch. Leave changes uncommitted. No branching, worktrees, stashing, pushes, releases or external issues. Never print credentials, read environment files into output, change a shared service or use a production database.

## Why this matters

A finite weekly series can end before the signed card expires. The preview still advertises every series, including one with no future run. In the March 22 fixture the service correctly claims the bots with zero schedules. Keep that benefit and make the choices accurately describe what can start.

## Current state and conventions

**`services/gifts.ts:244-247,358-368`** Preview exposes the full count while claim requires a choice and computes future dates.

```ts
        ...(routine.schedule.series && {
          weeks: routine.schedule.series.questions.length,
          description: describeSchedule(routine.schedule, "UTC"),
        }),
// …
    const choice = giftRoutineChoiceSchema.safeParse(deps.routineChoice).data
    if (!choice && current.starterBots.some((bot) => bot.routine))
      return { error: giftMessages.routineChoice }
    // A late claim joins the next date. Once a series ends, its bot and
    // the rest of the gift are still claimable without an expired schedule.
    const upcoming = current.starterBots.map(({ routine }) =>
      routine && choice
        ? nextRunAt(routine.schedule, choice.timezone, at)
        : null
    )
    const routineCount = upcoming.filter(Boolean).length
```

**`components/gift/gift-content.tsx:144-159,226-232`** The same boolean currently drives both API input and visible options.

```tsx
  const routines = gift.bots.flatMap(({ name, routine }) =>
    routine ? [{ name, routine }] : []
  )
  const hasRoutines = routines.length > 0
  async function claim(enabled: boolean) {
    if (!account || pending) return
    setPending(true)
    setError("")
    try {
      const result = await account.claim(
        hasRoutines
          ? {
              enabled,
              timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            }
          : undefined
// …
              {pending
                ? "Claiming your gift…"
                : hasRoutines
                  ? "Claim & start routines"
                  : "Claim your gift"}
            </button>
            {hasRoutines && (
```

**`lib/routine-policy.ts:224-228,269-272,282-285`** The first date can be independent of the subsequent weekly anchor. The cutoff is strict.

```ts
function seriesDate({ start, weeklyFrom }: QuestionSeries, index: number) {
  return weeklyFrom && index > 0
    ? new Date(Date.parse(weeklyFrom) + (index - 1) * weekMs)
    : new Date(Date.parse(start) + index * weekMs)
}
// …
        const current = Math.max(0, seriesWeek(series, after, zone))
        for (let i = current; i < series.questions.length; i++) {
          const date = seriesDate(series, i)
          const at = zonedTime(
// …
          if (at > after) return at
        }
        return null
      }
```

**`tests/gifts.test.ts:754-757,771-774`** Preserve the privacy assertion and zero-row outcome.

```ts
    const preview = await service.previewGift(card.token, null, { secret, now })
    assert.ok(preview.state === "available")
    assert.equal(preview.bots[0].routine?.weeks, 3)
    assert.doesNotMatch(JSON.stringify(preview), /One\?/)
// …
    if (i === 2) {
      assert.equal(rows.length, 0)
      continue
    }
```

Reuse `resolveOnceInstant` in `lib/routine-policy.ts:198–206` for recipient wall time, including DST. Preserve the current claim buttons, styles, keyboard focus, explicit choice for upcoming work, and the download-first receipt. Follow `tests/gift-demo.test.tsx:1–6,331–378` for DOM setup and injected claim calls. Gift links are private. Never use real signed cards in tests.

## Scope

Only edit the files below, this plan's execution record and your index row. Create only files marked new.

- `lib/routine-policy.ts`
- `lib/gift-policy.ts`
- `services/gifts.ts`
- `components/gift/gift-content.tsx`
- `tests/gifts.test.ts`
- `tests/gift-demo.test.tsx`
- `tests/routine-policy.test.ts`

Keep out of scope — Routine execution, existing claim link format, recipient matching, gift duration, capacity locks, marketing pages, greeting logic, app downloads and general scheduling policy. Never expose question text, prompt, giver-only notes, tokens or account identifiers. No schema changes, migrations, new packages or mobile edits.

## Commands and constraints

Use the existing pnpm installation and lockfile. CI runs Node 24. Check tool availability with `pnpm --version` and `node --version`. Do not reinstall dependencies. Read the applicable installed Next.js 16 guide under `node_modules/next/dist/docs/01-app/01-getting-started/` before coding (05-server-and-client-components.md). Use strict TypeScript and match the existing style.
Worker imports must stay independent of Next.js, Clerk's Next integration and Sentry's Next SDK. Read `docs/autonomy.md` before changing routine, approval or activity behavior.

Use `node:test` and `node:assert/strict` under tsx. Keep all tests offline. Follow `tests/helpers/test-db.ts:12–35`. Start PGlite in before(), dynamically import the DB and its consumers afterwards and stop the database in after(). No real provider, secrets or environment file.

| Gate | Command | Expected |
|---|---|---|
| Focused | `pnpm exec tsx --test tests/gifts.test.ts tests/gift-demo.test.tsx tests/gift-policy.test.ts tests/routine-policy.test.ts` | Exit 0 after implementation |
| Lint | `pnpm exec eslint lib/routine-policy.ts lib/gift-policy.ts services/gifts.ts components/gift/gift-content.tsx tests/gifts.test.ts tests/gift-demo.test.tsx tests/routine-policy.test.ts` | Exit 0 |
| Format | `pnpm exec prettier --check lib/routine-policy.ts lib/gift-policy.ts services/gifts.ts components/gift/gift-content.tsx tests/gifts.test.ts tests/gift-demo.test.tsx tests/routine-policy.test.ts` | Exit 0 for edited files |
| Typecheck | `pnpm typecheck --incremental false` | Exit 0 |
| Offline suite | `pnpm test` | Exit 0, no failures |
| Build | `pnpm build` | CI only for this scope. Exit 0 with Next and the custom server bundle. Do not start a second server. |

## Steps

### 1. Specify the expired state

Extend tests/gift-demo.test.tsx with an opened signed-in card containing a finite schedule whose last local date is in the past. Pass the proposed optional lastDate through a fixture variable. Assert that only Claim your gift is offered and no scheduled routine, start, pause or AI-charge promise appears. Preserve the existing evergreen fixture.

Run `pnpm exec tsx --test tests/gift-demo.test.tsx`. Expect the expired fixture to fail because hasRoutines is true.

### 2. Send only the last calendar date

Add a browser-safe helper in lib/routine-policy.ts that returns seriesDate(series, series.questions.length - 1) as YYYY-MM-DD. Reuse the existing anchor math. Add optional lastDate to the finite preview type and construct it explicitly in previewStarter in services/gifts.ts. Keep weeks as the total count, never call it the remaining count. Leave evergreen previews unchanged. In lib/gift-policy.ts add a pure eligibility function taking {lastDate?, time}, an IANA zone and a supplied instant. For finite schedules use resolveOnceInstant with the local date and time and compare strictly greater than now. Test against nextRunAt from the full schedule.

Run `pnpm exec tsx --test tests/routine-policy.test.ts tests/gifts.test.ts`. Expect correct dates before, at and after the cutoff and no private question payload.

### 3. Separate display from the claim contract

In Revealed keep the original configured list distinct from the upcoming subset. Resolve the browser zone after hydration for finite schedules. Use a stable loading state until available and clean up any timer or visibility listener. Refresh at the nearest final occurrence and on tab return. Use the exact same zone for display and submission. Render only upcoming items and show start/paused buttons only for a nonempty subset. Show a short “This series has ended. You can still claim your bots.” message when appropriate. Keep ordinary gifts unchanged. With configured but all-expired series still send a validated zone and enabled false from the plain claim button, since claimGift requires a choice. Never infer enabled true. With no configured routines send undefined. Preserve the server's authoritative nextRunAt check and skip expired rows even for stale previews.

Run `pnpm exec tsx --test tests/gift-demo.test.tsx`. Expect the expired, ordinary and mixed card tests to pass with the exact claim arguments.

### 4. Check the boundary on stale pages

In tests/gifts.test.ts pair a preview just before the final slot with a claim just after. Assert success, the starter bot and zero routine rows. In the component test use a controlled clock and simulate returning to the tab. Verify the plain button remains usable and no unwanted automatic claim occurs. Run all focused tests.

Run `pnpm exec tsx --test tests/gifts.test.ts tests/gift-demo.test.tsx tests/gift-policy.test.ts tests/routine-policy.test.ts`. Expect exit 0 with all selected tests passing.

## Test plan

Cover one question, weeklyFrom, a DST transition, exact final instant, two zones with different eligibility at the same instant, an all-expired card, one expired plus one active, no routine, ordinary weekly and an already claimed card. Check both enabled and paused choices and protected states. The fixture starting 2027-03-07 with three weekly questions ends March 21 at 17:00 in the recipient's zone. Test the public preview JSON omits questions and private prompts.

## Done criteria

- [x] All local gates above exit 0, including the focused check. Record the commands, actual counts and any CI-only checks left to run.
- [x] The all-expired UI shows zero start or pause buttons and exactly one plain claim button. The service creates zero expired routines and both mixed choices affect only future rows.
- [x] `git diff --check` exits 0 for your changes. Compare `git status --short` with the initial snapshot, including untracked files. Only the permitted paths changed in this task.
- [x] Add evidence under Execution record and set the matching index row to DONE after local checks pass. If blocked, mark BLOCKED with the reason. Track live release separately.

## STOP conditions

Stop if an invalid or unavailable browser zone would force an assumed schedule, if the service starts creating paused rows for expired schedules, or if a privacy-sensitive field would need to enter the preview. Never hide a server validation error by claiming with automatic scheduling.

## Maintenance and release

Keep date projection and nextRunAt synchronized when series math changes. A stale client clock can affect display, so server eligibility remains decisive. The policy modules are shared with the worker. Include a signed-in UI check in release QA without claiming any real gifts.

A production release needs a separate Trigger.dev worker deployment alongside Railway. A main push deploys Railway automatically. Report this to the owner and leave release actions for explicit authorization.

## Execution record

Local verification complete on Node 26.3.0. The expired card previously offered automatic scheduling. It now shows only plain claim and sends an explicit paused choice when all series have ended. Verified the strict cutoff, DST, returning to a tab, mixed schedules, stale claims and preview privacy. An earlier UI run timed out on the existing clipboard case. It passed unchanged on rerun.

- `pnpm exec tsx --test --test-concurrency=2 tests/gifts.test.ts tests/gift-demo.test.tsx tests/gift-policy.test.ts tests/routine-policy.test.ts` passed (63 tests).
- Scoped ESLint and Prettier checks passed on the changed TypeScript files.
- `pnpm typecheck --incremental false` passed. `pnpm exec tsx --test --test-concurrency=3 tests/*.test.ts tests/*.test.tsx components/landing/bot/*.test.ts` (the pnpm test file set with bounded concurrency) passed (1443 tests, zero failures) in an isolated copy of the cumulative source at this step.
- `git diff --check` passed. The production build remains a CI check. No deployment or live provider verification was performed.

The signed-in browser check remains release QA. The server decides which routines are still eligible even if the device clock is inaccurate.
