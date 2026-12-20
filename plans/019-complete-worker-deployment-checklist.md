# Plan 019 — Complete the Trigger.dev production configuration checklist

> Read the whole plan before editing. Run each check in order from the root of ai-teammates. Stop and report any unexpected result. Update only your row in the current section of plans/README.md and the execution record here.

## Status

- DONE · Finding #11 · P3 · documentation and developer experience
- Effort S (hours) · Risk LOW · Confidence HIGH
- Depends on no other plan.
- Planned at commit `0c938e4`, 2026-12-20 (America/Chicago)

## Drift check and Git workflow

Run these first. Compare the excerpts with the current files including uncommitted work. Expect no unexplained changes in scope. Earlier planned edits outside these excerpts and other index rows are fine. Preserve everyone's work. Stop on conflicting edits or changed assumptions.

```sh
git status --short --branch
git diff --stat 0c938e4..HEAD -- README.md RAILWAY_TEMPLATE.md plans/019-complete-worker-deployment-checklist.md plans/README.md
git diff HEAD -- README.md RAILWAY_TEMPLATE.md
```

Stay on the current branch. Leave changes uncommitted. No branching, worktrees, stashing, pushes, releases or external issues. Never print credentials, read environment files into output, change a shared service or use a production database.

## Why this matters

The short production lists leave out DATABASE_URL_UNPOOLED, which the worker needs for session locks. They also omit the key that enables web tools. A new operator following those lists can end up with a working web process and a worker missing necessary configuration. This is documentation drift. No live configuration was inspected.

## Current state and conventions

**`README.md:250-252`** The production list below this heading omits the direct URL. The later section at line 306 does require it.

```text
**3. Give the tasks their variables**

Add these to the project's production environment in Trigger.dev:
```

**`RAILWAY_TEMPLATE.md:78`** The template independently lists a subset.

```text
In Trigger.dev, add these to the project's production environment: `DATABASE_URL`, `CLERK_SECRET_KEY`, `E2B_API_KEY`, `NEON_AI_GATEWAY_BASE_URL` and `NEON_AI_GATEWAY_TOKEN`. Add `ANTHROPIC_API_KEY` if you set it on Railway, and `NEXT_PUBLIC_SENTRY_DSN` if you use Sentry.
```

**`lib/session-lock.ts:8-13`** This pool requires the direct connection.

```ts
export function createSessionLockPool(applicationName: string, max: number) {
  const { postgres } = parseEnv(config, ["DATABASE_URL_UNPOOLED"])
  // Session locks require a direct connection, never a transaction pooler.
  // Separate from application connections; no transaction is held across E2B.
  const pool = new Pool({
    connectionString: postgres.databaseUrlUnpooled,
```

**`trigger/chat.ts:811-823`** The web tool set is conditional on Tavily.

```ts
      const contextDev = process.env.CONTEXT_DEV_API_KEY?.trim()
        ? createContextDevClient(meteredWeb(contextDevCost, "context"))
        : undefined
      const webTools = process.env.TAVILY_API_KEY?.trim()
        ? createWebTools(
            createTavilyClient(meteredWeb(tavilyCost, "web")),
            // App-funded and free to the person, on every plan
            process.env.FIRECRAWL_API_KEY?.trim()
              ? createFirecrawlClient()
              : undefined,
            contextDev
          )
        : {}
```

**`package.json:44`** Match this exact SDK version when documenting the CLI.

```ts
    "@trigger.dev/sdk": "4.7.4",
```

Match the names-only convention of the setup sections. `docs/chatgpt-auth.md:22–32` lists the optional ChatGPT configuration. `lib/user-secrets.ts:35` also reads CHATGPT_TOKEN_ENCRYPTION_KEY independently of plan usage. `lib/notify.ts:36` checks EXPO_ACCESS_TOKEN. `trigger/init.ts:13` reads the Sentry DSN. `README.md:214,296,306` describes provider placement and the two database roles.

## Scope

Only edit the files below, this plan's execution record and your index row. Create only files marked new.

- `README.md`
- `RAILWAY_TEMPLATE.md`

Keep out of scope — Application code, AGENTS.md, SDK or CLI upgrades, template provisioning, unrelated pricing and identity copy, credential management, environment changes, production checks or deployments. No schema changes, migrations, new packages or mobile edits.

## Commands and constraints

Use the existing pnpm installation and lockfile. CI runs Node 24. Check tool availability with `pnpm --version` and `node --version`. Do not reinstall dependencies. Keep the patch Markdown-only.

| Gate | Command | Expected |
|---|---|---|
| Focused | Run the Node check in step 4 | Exit 0 after implementation |
| Markdown | `git diff --check -- README.md RAILWAY_TEMPLATE.md` | Exit 0, no whitespace errors. ESLint does not apply to Markdown. |
| Typecheck | `pnpm typecheck --incremental false` | Exit 0 |
| Offline suite | `pnpm test` | Exit 0, no failures |
| Build | `pnpm build` | CI only for this scope. Exit 0 with Next and the custom server bundle. Do not start a second server. |

## Steps

### 1. Verify the discrepancy using names only

Inspect the two deployment sections relative to the runtime reads below. Make a list of required versus feature-specific names before editing. Only inspect tracked source and documentation. The existing worker list is in README.md lines 250–265 and the template equivalent is at line 78.

Run `rg -n -o 'DATABASE_URL_UNPOOLED|TAVILY_API_KEY|CONTEXT_DEV_API_KEY|FIRECRAWL_API_KEY|EXPO_ACCESS_TOKEN|CHATGPT_TOKEN_ENCRYPTION_KEY' lib/session-lock.ts trigger/chat.ts lib/notify.ts lib/user-secrets.ts`. Expect all six names in the indicated sources. The first two are missing from both short production lists.

### 2. Write a complete names-only checklist

In README.md replace the short worker variable block with a names-only checklist. Enclose just that checklist between two identical `<!-- worker-env -->` comments for the focused check. List DATABASE_URL for pooled queries and DATABASE_URL_UNPOOLED for direct session locks. Include production CLERK_SECRET_KEY, E2B_API_KEY, NEON_AI_GATEWAY_BASE_URL and NEON_AI_GATEWAY_TOKEN. Mark TAVILY_API_KEY necessary for web tools, COMPOSIO_API_KEY for connected apps, ANTHROPIC_API_KEY for consented routing, FIRECRAWL_API_KEY and CONTEXT_DEV_API_KEY for their readers, EXPO_ACCESS_TOKEN for secured push and NEXT_PUBLIC_SENTRY_DSN for diagnostics. Include the five ChatGPT names in the focused check, point to docs/chatgpt-auth.md for client type and provisioning, and note the shared encryption key requirement for saved secrets. Never recommend turning on plan usage without provider approval. Explain how to prepare the variables before worker deployment. Keep build/deploy-only names and Railway-specific keys outside the worker block.

Run `rg -c '<!-- worker-env -->' README.md`. Expect exactly 2.

### 3. Align the template and release sequence

Put the same marked list in RAILWAY_TEMPLATE.md, linking to the README for maintenance. Keep the template useful to people with their own profile while showing the exact pinned Krafty deploy command from README.md as an example. Remove the suggestion to load the local environment file during a production deployment. Outside the marked list explain that the Railway Trigger key is production-specific and local Clerk and Trigger credentials must never be copied into production. Keep development-only routine settings out. Describe the two release targets separately. Do not run any examples.

Run `rg -c '<!-- worker-env -->' RAILWAY_TEMPLATE.md`. Expect exactly 2.

### 4. Check both blocks

The check reads only the two Markdown files and the project's manifest. Inspect the changed hunks for accidental instructions to use local credentials.

Run the following from the repository root. Expect `README.md OK` and `RAILWAY_TEMPLATE.md OK`, exit 0. The in-memory negative control must reject a checklist missing the direct database setting.

```sh
node <<'NODE'
const fs = require("node:fs")
const assert = require("node:assert/strict")
const version = require("./package.json").dependencies["@trigger.dev/sdk"]
const requiredNames = [
  "DATABASE_URL", "DATABASE_URL_UNPOOLED", "CLERK_SECRET_KEY", "E2B_API_KEY",
  "NEON_AI_GATEWAY_BASE_URL", "NEON_AI_GATEWAY_TOKEN", "TAVILY_API_KEY",
  "ANTHROPIC_API_KEY", "COMPOSIO_API_KEY", "CONTEXT_DEV_API_KEY",
  "FIRECRAWL_API_KEY", "NEXT_PUBLIC_SENTRY_DSN", "EXPO_ACCESS_TOKEN",
  "CHATGPT_CLIENT_ID", "CHATGPT_CLIENT_SECRET", "CHATGPT_REDIRECT_URI",
  "CHATGPT_TOKEN_ENCRYPTION_KEY", "CHATGPT_PLAN_USAGE_ENABLED"
]
function verify(block) {
  const names = new Set(block.match(/\b[A-Z][A-Z0-9_]+\b/g))
  for (const name of requiredNames) assert(names.has(name), name)
  assert(!names.has("KRAFTY_DEV_ROUTINES"))
  assert(!/[A-Z][A-Z0-9_]+\s*=/.test(block))
}
for (const file of ["README.md", "RAILWAY_TEMPLATE.md"]) {
  const text = fs.readFileSync(file, "utf8")
  const parts = text.split("<!-- worker-env -->")
  assert.equal(parts.length, 3, file)
  verify(parts[1])
  assert.throws(() => verify(parts[1].replaceAll("DATABASE_URL_UNPOOLED", "")),
    /DATABASE_URL_UNPOOLED/)
  assert(text.includes("trigger.dev@" + version + " deploy --profile ai-teammates"))
  console.log(file, "OK")
}
NODE
```

## Test plan

Use the focused Node assertion as the regression check. Verify that a missing direct URL fails independently of DATABASE_URL, and that web-only variables elsewhere in the document cannot satisfy the worker check. Use in-memory string replacement for a negative control, never alter actual deployment settings. `git diff --check -- README.md RAILWAY_TEMPLATE.md` must be silent. No new source tests are needed for these prose changes.

## Done criteria

- [x] All local gates above exit 0, including the focused check. Record the commands, actual counts and any CI-only checks left to run.
- [x] Both checklists pass the exact-name and pinned-version assertion. No environment file, script, CLI configuration or service has changed.
- [x] `git diff --check` exits 0 for your changes. Compare `git status --short` with the initial snapshot, including untracked files. Only the permitted paths changed in this task.
- [x] Add evidence under Execution record and set the matching index row to DONE after local checks pass. If blocked, mark BLOCKED with the reason. Track live release separately.

## STOP conditions

Stop if runtime reads conflict with the recorded placement, the manifest uses a range instead of a pinned SDK, or an apparent discrepancy can only be resolved by reading secrets. Do not infer production outages or rotate keys.

## Maintenance and release

Whenever a worker import adds a variable, update both sections and the name checks. Verify the optional feature list when routing, push, saved-secret handling or the CLI version changes.

Documentation only. Do not run deployment commands or change any environment.

## Execution record

Local verification complete on Node 26.3.0. Both original short lists omitted DATABASE_URL_UNPOOLED and TAVILY_API_KEY. Confirmed the two new checklists match, each with 18 names and the pinned 4.7.4 deployment command outside the markers. No environment files, credentials or service settings changed.

- The checklist assertion in step 4 passed for both documents and its negative controls. Markdown whitespace checks passed.
- `pnpm typecheck --incremental false` passed. `pnpm test` passed (1448 tests, zero failures) in the checkout.
- `git diff --check` passed. The production build remains a CI check. No deployment or live provider verification was performed.
