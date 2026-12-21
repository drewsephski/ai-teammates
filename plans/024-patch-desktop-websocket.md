# Plan 024 — Update the desktop gateway’s direct ws dependency

> Read the full plan, run the drift check, then work through the gates in order. Record results here and update only row 024 in `plans/README.md` unless the reviewer maintains the index.

## Status

- DONE · Finding #5 · P1 · Security · dependencies
- Effort S (hours) · Change risk LOW · Confidence HIGH
- Dependencies — None
- Planned at commit `60b0698`, 2026-12-21 (America/Chicago)

## Drift check and Git workflow

Run first from the root of `ai-teammates`. Compare committed, staged, unstaged and new paths to the excerpts below. Expected changes from earlier work are acceptable only when the required behavior still holds. Preserve other sessions’ edits and existing index entries.

```sh
git status --short --branch
git diff --stat 60b0698..HEAD -- package.json pnpm-lock.yaml tests/desktop-bridge.test.ts plans/024-patch-desktop-websocket.md plans/README.md
git diff HEAD -- package.json pnpm-lock.yaml tests/desktop-bridge.test.ts
```

Stay on the current branch. Leave changes uncommitted. No branches, worktrees, stash, pushes, issues, releases, live checks, production database access or shared server restarts. Keep credentials and environment contents out of output.

## Why this matters

The authenticated desktop gateway imports ws as both server and client. Its direct lock entry resolves 8.22.0. The [reviewed upstream advisory](https://github.com/advisories/GHSA-37g9-w4hg-h9qr) identifies a memory exhaustion issue fixed in the 8.x line at 8.23.0. This is a dependency maintenance change. No production incident or live exploit was observed.

## Current state

**`package.json:84`** Direct runtime range.

```json
    "ws": "^8.22.0",
```

**`pnpm-lock.yaml:209–211`** The root importer pins the installed release. A separate transitive resolution exists at 6950.

```yaml
      ws:
        specifier: ^8.22.0
        version: 8.22.0
```

**`lib/desktop-gateway.ts:54`** Authenticated incoming viewer server. The upstream client starts at 127 and the viewer attaches at 149.

```ts
const sockets = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 })
```

**`tests/desktop-bridge.test.ts:25–32`** Use the existing loopback test infrastructure.

```ts
async function listen() {
  const server = new WebSocketServer({ port: 0, host: "127.0.0.1" })
  servers.push(server)
  await once(server, "listening")
  return {
    server,
    url: `ws://127.0.0.1:${(server.address() as AddressInfo).port}`,
  }
```

## Scope

Edit only the following paths, plus this plan’s execution record and its index row.

- `package.json`
- `pnpm-lock.yaml`
- `tests/desktop-bridge.test.ts`

**Out of scope** — No global overrides, unrelated dependency upgrades, package-lock.json, gateway logic, custom server edits, network probes, stress tests or external sockets.

## Conventions and tools

Use the existing pnpm 10 workspace and strict TypeScript. Target Node 24. Only the scoped package update below is intended. Read `node_modules/next/dist/docs/01-app/01-getting-started/02-project-structure.md` before coding.

Use `node:test` and `node:assert/strict` with the existing tsx runner. No environment file, real messages, external providers or spent credits.

## Commands and expected results

| Purpose | Command | Success |
|---|---|---|
| Toolchain | `pnpm --version && node --version` | Both available |
| Focused | `pnpm exec tsx --test tests/desktop-bridge.test.ts tests/desktop-input-gate.test.ts tests/desktop-pause.test.ts` | Exit 0 after the fix |
| Lint | `pnpm exec eslint tests/desktop-bridge.test.ts` | Exit 0 |
| Format | `pnpm exec prettier --check tests/desktop-bridge.test.ts` | All edited TypeScript passes |
| Type check | `pnpm typecheck --incremental false` | Exit 0 |
| Offline suite | `pnpm test` | Zero failures |
| CI build | `pnpm build` | Next.js and custom server bundle both succeed on Node 24 |

Limit formatting to files this plan actually changes. CI builds use placeholder configuration. Report the build separately if it was not run locally. An expected failing regression below is a baseline observation, never a passing final gate.

## Steps

### 1. Confirm the affected direct resolution

- Run `pnpm why ws` and inspect the root entry separately from transitive copies.
- Add a normal loopback regression to `tests/desktop-bridge.test.ts` using its existing sockets, one small ping and matching pong, a normal payload and a clean close.
- Register listeners before sending, use a bounded timeout, and close all fixtures. No load tests or reproductions of the advisory.

**Verify** — `pnpm exec tsx --test tests/desktop-bridge.test.ts`

The ordinary handshake and close work at baseline. The version check below still reports 8.22.0.

### 2. Raise the minimum version

- Use `pnpm add 'ws@^8.23.0' --ignore-scripts` for this one direct dependency. Prefer the lowest available patched compatible 8.x when resolving. Include the manifest and pnpm lockfile.
- Review `git diff -- package.json pnpm-lock.yaml` for the importer, integrity entries and necessary peer snapshot changes. Keep @types/ws unchanged unless a separate incompatibility is demonstrated.
- Do not reinstall node_modules or accept a package-manager switch.

**Verify** — `pnpm exec tsx --test tests/desktop-bridge.test.ts tests/desktop-input-gate.test.ts`

Tests pass against the updated installed package. The version gate now exits 0.

### 3. Verify the shipped dependency path

- Repeat `pnpm why ws` and `pnpm audit --prod --json` with output limited to package names, advisory IDs and matching version paths. Confirm GHSA-37g9-w4hg-h9qr no longer applies to the direct gateway resolution.
- Record residual transitive owners separately. Run the frozen-lockfile CI checks in a clean CI environment when available. Preserve the Node 24 external-package server build.

**Verify** — `pnpm exec tsx --test tests/desktop-bridge.test.ts tests/desktop-input-gate.test.ts tests/desktop-pause.test.ts`

All selected tests pass. Remaining unrelated audit entries do not invalidate the direct resolution check.

## Test plan

- Use this gate before and after the update — `node -e 'const v=require("ws/package.json").version; const [major,minor,patch]=v.split(".").map(Number); console.log(v); process.exitCode=major===8 && minor>=23 && Number.isInteger(patch)?0:1'` must print a stable patched 8.x and exit 0 after updating.
- Confirm normal message forwarding in both directions and teardown without leaked listeners or unhandled socket errors. Existing close-code and desktop input tests remain green.

## Done criteria

- [x] `pnpm exec tsx --test tests/desktop-bridge.test.ts tests/desktop-input-gate.test.ts tests/desktop-pause.test.ts` exits 0 with the new assertions active.
- [x] Scoped ESLint and Prettier checks above exit 0.
- [x] `pnpm typecheck --incremental false` and `pnpm test` exit 0. Record totals and any separate CI build result.
- [x] `git diff --check -- package.json pnpm-lock.yaml tests/desktop-bridge.test.ts` exits 0. Compare `git status --short` with the initial inventory to verify all new edits are in scope.
- [x] Record verification below, then mark row 024 DONE in `plans/README.md`. Keep release status separate.

## STOP conditions

Stop if the registry lacks a patched 8.x, pnpm asks to remove node_modules, unrelated lockfile churn cannot be isolated or the direct package still resolves below the patched floor.

Stop and report conflicting drift, a failed gate that persists after a reasonable correction, or a required edit beyond scope. Record the failing command and the smallest unresolved decision. Never discard another session’s work.

## Maintenance and release

Future ranges must retain a safe minimum for reproducible installs. Never use a zero advisory count across the repository as the acceptance test for this direct fix.

Railway rebuild required. Check the worker dependency graph before release since shared SDK peer snapshots may move. No runtime configuration changes.

## Execution record

Verified locally on main at `60b0698` plus the uncommitted queue. 18 focused tests and 1463 full-suite tests passed. Scoped ESLint, Prettier, non-incremental type checking and diff checks passed. The combined local Node 24 production build passed with CI placeholders. Hosted CI and release checks remain pending. pnpm selected ws 8.23.4. The direct version gate and loopback test passed. Production audit still reports GHSA-37g9-w4hg-h9qr, GHSA-58qx-3vcg-4xpx and GHSA-96hv-2xvq-fx4p on the separate ws 8.17.1 via Trigger.dev core → socket.io-client → engine.io-client. No transitive override.
