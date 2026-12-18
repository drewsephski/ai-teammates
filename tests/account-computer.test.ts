import assert from "node:assert/strict"
import { after, before, test } from "node:test"
import { eq } from "drizzle-orm"

import { startTestDatabase } from "./helpers/test-db"

const A = "user_a"
const B = "user_b"

let database: Awaited<ReturnType<typeof startTestDatabase>>
let db: typeof import("../db").db
let schema: typeof import("../db/schema")
let computer: typeof import("../lib/account-computer")

const noSleep = async () => {}
const turn = (n: number, botId = "bot_a1", chatId = "chat_a1") => ({
  runKey: `ai:run_${n}:1`,
  botId,
  chatId,
})

// Sandbox IDs are unique across the whole table
let created = 0
function fakeProvider() {
  const calls: string[] = []
  return {
    calls,
    provider: {
      create: async (userId: string) => {
        calls.push(`create:${userId}`)
        return `sbx_${++created}`
      },
      remove: async (id: string) => {
        calls.push(`remove:${id}`)
      },
      exists: async (id: string) => {
        calls.push(`exists:${id}`)
        return false
      },
      pause: async (id: string) => {
        calls.push(`pause:${id}`)
      },
    },
  }
}

before(async () => {
  database = await startTestDatabase()
  ;({ db } = await import("../db"))
  schema = await import("../db/schema")
  computer = await import("../lib/account-computer")
  await db.insert(schema.bots).values([
    { id: "bot_a1", userId: A, name: "Quill", job: "Writer" },
    { id: "bot_a2", userId: A, name: "Ledger", job: "Analyst" },
    { id: "bot_b1", userId: B, name: "Scout", job: "Researcher" },
    // A computer exists only for someone with a bot
    ...[
      "user_ensure",
      "user_reset",
      "user_alive",
      "user_pause",
      "user_low",
      "user_expire",
      "user_touch",
      "user_dead",
      "user_dead_paid",
      "user_live_turn",
      "user_legacy",
    ].map((userId) => ({
      id: `bot_${userId}`,
      userId,
      name: "Bot",
      job: "Helps",
    })),
  ])
  await db.insert(schema.chats).values([
    { id: "chat_a1", userId: A, kind: "direct" },
    { id: "chat_a2", userId: A, kind: "direct" },
  ])
})

after(async () => {
  await database?.stop()
})

test("two concurrent acquires: exactly one wins", async () => {
  const results = await Promise.all([
    computer.acquireComputerLease(A, turn(1), { waitMs: 0, sleep: noSleep }),
    computer.acquireComputerLease(A, turn(2, "bot_a2", "chat_a2"), {
      waitMs: 0,
      sleep: noSleep,
    }),
  ])
  assert.equal(results.filter((result) => result.ok).length, 1)
  const loser = results.find((result) => !result.ok)
  assert.ok(loser && !loser.ok)
  const winnerBot = results[0].ok ? "bot_a1" : "bot_a2"
  assert.equal(loser.heldBy.botId, winnerBot)
  await db
    .update(schema.computers)
    .set({ leaseRunKey: null })
    .where(eq(schema.computers.userId, A))
})

test("release only by the holder's run key", async () => {
  await computer.releaseComputerLease(A, "x")
  assert.deepEqual(
    await computer.acquireComputerLease(A, turn(3), { waitMs: 0 }),
    { ok: true }
  )
  const other = turn(4, "bot_a2", "chat_a2")
  await computer.releaseComputerLease(A, other.runKey)
  const blocked = await computer.acquireComputerLease(A, other, {
    waitMs: 0,
    sleep: noSleep,
  })
  assert.equal(blocked.ok, false)
  assert.deepEqual((await computer.computerInUseBy(A))?.name, "Quill")
  // The holder renews its own lease
  assert.deepEqual(
    await computer.acquireComputerLease(A, turn(3), { waitMs: 0 }),
    { ok: true }
  )
  await computer.releaseComputerLease(A, turn(3).runKey)
  assert.equal(await computer.computerInUseBy(A), null)
  assert.deepEqual(
    await computer.acquireComputerLease(A, other, { waitMs: 0 }),
    { ok: true }
  )
})

test("a waiting acquire succeeds once the holder releases", async () => {
  await computer.releaseComputerLease(A, turn(4).runKey)
  await computer.acquireComputerLease(A, turn(5), { waitMs: 0 })
  let polls = 0
  const result = await computer.acquireComputerLease(
    A,
    turn(6, "bot_a2", "chat_a2"),
    {
      waitMs: 10_000,
      pollMs: 2_000,
      sleep: async () => {
        polls++
        await computer.releaseComputerLease(A, turn(5).runKey)
      },
    }
  )
  assert.deepEqual(result, { ok: true })
  assert.equal(polls, 1)
  await computer.releaseComputerLease(A, turn(6).runKey)
})

test("a long call's hold keeps the lease past the usual two minutes", async () => {
  const holder = turn(30)
  await computer.releaseComputerLease(A, turn(4, "bot_a2", "chat_a2").runKey)
  const now = Date.now()
  assert.deepEqual(
    await computer.acquireComputerLease(A, holder, {
      waitMs: 0,
      holdMs: 600_000,
      now: () => now,
    }),
    { ok: true }
  )
  const [row] = await db
    .select({ expiresAt: schema.computers.leaseExpiresAt })
    .from(schema.computers)
    .where(eq(schema.computers.userId, A))
  assert.equal(row.expiresAt?.getTime(), now + 600_000 + 2 * 60_000)
  // Three minutes later another turn still can't take it
  const other = await computer.acquireComputerLease(
    A,
    turn(31, "bot_a2", "chat_a2"),
    { waitMs: 0, sleep: noSleep, now: () => now + 3 * 60_000 }
  )
  assert.equal(other.ok, false)
  await computer.releaseComputerLease(A, holder.runKey)
})

test("inUseBy hides expired leases, and an expired lease is taken over", async () => {
  await computer.acquireComputerLease(A, turn(7), { waitMs: 0 })
  assert.equal((await computer.computerInUseBy(A))?.botId, "bot_a1")
  await db
    .update(schema.computers)
    .set({ leaseExpiresAt: new Date(Date.now() - 1_000) })
    .where(eq(schema.computers.userId, A))
  assert.equal(await computer.computerInUseBy(A), null)
  assert.deepEqual(
    await computer.acquireComputerLease(A, turn(8, "bot_a2", "chat_a2"), {
      waitMs: 0,
    }),
    { ok: true }
  )
  assert.equal((await computer.computerInUseBy(A))?.name, "Ledger")
  await computer.releaseComputerLease(A, turn(8).runKey)
})

test("the holder's name is owner-scoped", async () => {
  // A lease row pointing at another account's bot never names it
  await db
    .insert(schema.computers)
    .values({
      userId: B,
      leaseBotId: "bot_b1",
      leaseRunKey: "ai:run_9:1",
      leaseExpiresAt: new Date(Date.now() + 60_000),
    })
    .onConflictDoNothing()
  assert.equal((await computer.computerInUseBy(B))?.name, "Scout")
  assert.equal(await computer.computerInUseBy("nobody"), null)
  await db
    .update(schema.computers)
    .set({ leaseBotId: "bot_a1" })
    .where(eq(schema.computers.userId, B))
  const held = await computer.computerInUseBy(B)
  assert.equal(held?.name, "Another bot")
  await db
    .update(schema.computers)
    .set({ leaseBotId: null, leaseRunKey: null, leaseExpiresAt: null })
    .where(eq(schema.computers.userId, B))
})

test("deleting the holding bot clears the holder", async () => {
  await db.insert(schema.bots).values({
    id: "bot_tmp",
    userId: A,
    name: "Temp",
    job: "x",
  })
  await computer.acquireComputerLease(A, turn(10, "bot_tmp", "chat_a1"), {
    waitMs: 0,
  })
  await db.delete(schema.bots).where(eq(schema.bots.id, "bot_tmp"))
  assert.equal((await computer.computerInUseBy(A))?.botId, "")
  await computer.releaseComputerLease(A, turn(10).runKey)
})

test("ensureAccountComputer creates once and reuses the computer", async () => {
  const { provider, calls } = fakeProvider()
  const user = "user_ensure"
  const ids = await Promise.all([
    computer.ensureAccountComputer(user, provider),
    computer.ensureAccountComputer(user, provider),
  ])
  assert.equal(ids[0], ids[1])
  assert.deepEqual(calls, [`create:${user}`])
  assert.equal(await computer.accountComputerId(user), ids[0])
  assert.deepEqual(
    await computer
      .listComputerOwners()
      .then((rows) => rows.filter((row) => row.userId === user)),
    [{ sandboxId: ids[0], userId: user }]
  )
})

test("a computer from the stock template is replaced on its next use, unless another turn holds it", async () => {
  const { provider, calls } = fakeProvider()
  const user = "user_legacy"
  const templates = new Map<string, string>()
  const aware = {
    ...provider,
    create: async (userId: string) => {
      const id = await provider.create(userId)
      templates.set(id, "krafty-desktop")
      return id
    },
    template: async (id: string) => {
      calls.push(`template:${id}`)
      return templates.get(id) ?? null
    },
  }
  const old = await computer.ensureAccountComputer(user, aware)
  templates.set(old, "desktop")
  // Another turn is on it: left alone for now
  assert.deepEqual(
    await computer.acquireComputerLease(
      user,
      turn(1, "bot_user_legacy", "chat_a1"),
      {
        sleep: noSleep,
      }
    ),
    { ok: true }
  )
  assert.equal(await computer.ensureAccountComputer(user, aware), old)
  assert.equal(
    await computer.ensureAccountComputer(user, aware, { runKey: "ai:run_9:1" }),
    old
  )
  // The turn holding it gets the replacement
  const replaced = await computer.ensureAccountComputer(user, aware, {
    runKey: turn(1).runKey,
  })
  assert.notEqual(replaced, old)
  assert.equal(await computer.accountComputerId(user), replaced)
  assert.ok(calls.includes(`remove:${old}`))
  // Only once: the new computer is from the template
  assert.equal(await computer.ensureAccountComputer(user, aware), replaced)
  assert.equal(calls.filter((call) => call.startsWith("create")).length, 2)
  // A provider that can't say keeps the computer
  assert.equal(
    await computer.ensureAccountComputer(user, {
      ...aware,
      template: async () => {
        throw new Error("down")
      },
    }),
    replaced
  )
  await computer.releaseComputerLease(user, turn(1).runKey)
})

test("reset replaces a missing computer, concurrent resets adopt one replacement", async () => {
  const { provider, calls } = fakeProvider()
  const user = "user_reset"
  await assert.rejects(
    computer.resetAccountComputer(user, undefined, provider),
    /not been provisioned/
  )
  const first = await computer.ensureAccountComputer(user, provider)
  const ids = await Promise.all([
    computer.resetAccountComputer(user, first, provider),
    computer.resetAccountComputer(user, first, provider),
  ])
  assert.equal(ids[0], ids[1])
  assert.notEqual(ids[0], first)
  assert.equal(calls.filter((call) => call.startsWith("create")).length, 2)
})

test("reset refuses a computer that still exists", async () => {
  const { provider } = fakeProvider()
  const user = "user_alive"
  const id = await computer.ensureAccountComputer(user, provider)
  await assert.rejects(
    computer.resetAccountComputer(user, id, {
      ...provider,
      exists: async () => true,
    }),
    /still exists/
  )
})

test("pause and delete act on the account's sandbox", async () => {
  const { provider, calls } = fakeProvider()
  const user = "user_pause"
  await computer.pauseAccountComputer(user, provider)
  assert.deepEqual(calls, [])
  const id = await computer.ensureAccountComputer(user, provider)
  await computer.pauseAccountComputer(user, provider)
  await computer.deleteAccountComputer(user, provider)
  assert.deepEqual(calls.slice(1), [`pause:${id}`, `remove:${id}`])
  assert.equal(await computer.accountComputerId(user), null)
})

test("nobody without a bot gets a computer, as during account deletion", async () => {
  const { provider, calls } = fakeProvider()
  await assert.rejects(
    computer.ensureAccountComputer("user_gone", provider),
    /Bot not found/
  )
  await assert.rejects(
    computer.acquireComputerLease("user_gone", turn(40), { waitMs: 0 }),
    /Bot not found/
  )
  assert.deepEqual(calls, [])
  const rows = await db
    .select()
    .from(schema.computers)
    .where(eq(schema.computers.userId, "user_gone"))
  assert.deepEqual(rows, [])
})

test("a renewal never shortens the turn's own lease", async () => {
  const holder = turn(41)
  const now = Date.now()
  await computer.acquireComputerLease(B, holder, {
    waitMs: 0,
    holdMs: 600_000,
    now: () => now,
  })
  await computer.acquireComputerLease(B, holder, {
    waitMs: 0,
    now: () => now + 1_000,
  })
  const [row] = await db
    .select({ expiresAt: schema.computers.leaseExpiresAt })
    .from(schema.computers)
    .where(eq(schema.computers.userId, B))
  assert.equal(row.expiresAt?.getTime(), now + 600_000 + 2 * 60_000)
  await computer.releaseComputerLease(B, holder.runKey)
})

test("renewal extends only the turn's own lease and never takes a free one", async () => {
  const holder = turn(50)
  const now = Date.now()
  // Free: nothing to renew, and nothing is taken
  assert.equal(await computer.renewComputerLease(B, holder.runKey, now), false)
  assert.equal(await computer.computerInUseBy(B), null)
  await computer.acquireComputerLease(B, holder, {
    waitMs: 0,
    holdMs: 600_000,
    now: () => now,
  })
  // Another turn's key renews nothing
  assert.equal(await computer.renewComputerLease(B, turn(51).runKey), false)
  // The holder's renewal keeps the longer hold
  assert.equal(
    await computer.renewComputerLease(B, holder.runKey, now + 1_000),
    true
  )
  const [row] = await db
    .select({ expiresAt: schema.computers.leaseExpiresAt })
    .from(schema.computers)
    .where(eq(schema.computers.userId, B))
  assert.equal(row.expiresAt?.getTime(), now + 600_000 + 2 * 60_000)
  await computer.releaseComputerLease(B, holder.runKey)
  // After release, a late renewal can't take it back
  assert.equal(await computer.renewComputerLease(B, holder.runKey), false)
  assert.equal(await computer.computerInUseBy(B), null)
})

test("a computer being created while the account is deleted doesn't survive it", async () => {
  const user = "user_deleting"
  await db
    .insert(schema.bots)
    .values({ id: "bot_deleting", userId: user, name: "Bot", job: "Helps" })
  const removed: string[] = []
  let finishCreate: () => void = () => {}
  const created = new Promise<void>((resolve) => {
    finishCreate = resolve
  })
  let started: () => void = () => {}
  const creating = new Promise<void>((resolve) => {
    started = resolve
  })
  const provider = {
    create: async () => {
      started()
      await created
      return "sbx_during_delete"
    },
    remove: async (id: string) => void removed.push(id),
    exists: async () => true,
    pause: async () => {},
  }
  // A desktop request passed its checks and is creating the computer
  const ensure = computer.ensureAccountComputer(user, provider)
  await creating
  // deleteAccount: bots first, then the computer under the account's lock,
  // then the final cleanup
  await db.delete(schema.bots).where(eq(schema.bots.userId, user))
  const deletion = computer.deleteAccountComputer(user, provider)
  finishCreate()
  // Either the registration is refused (no bot left) or it lands and the
  // deletion step removes it; both leave nothing behind.
  await ensure.then(
    () => {},
    (error: Error) => assert.match(error.message, /account was deleted/)
  )
  await deletion
  await db.delete(schema.computers).where(eq(schema.computers.userId, user))
  assert.deepEqual(removed, ["sbx_during_delete"])
  assert.equal(
    (await computer.listComputerOwners()).some(
      (owner) => owner.userId === user
    ),
    false
  )
  // A later request can't create one again
  await assert.rejects(
    computer.ensureAccountComputer(user, provider),
    /Bot not found/
  )
})

const days = (n: number) => n * 24 * 3_600_000
const yes = async () => true

async function row(userId: string) {
  const [found] = await db
    .select()
    .from(schema.computers)
    .where(eq(schema.computers.userId, userId))
  return found
}

test("provisioning a computer counts as using it", async () => {
  const { provider } = fakeProvider()
  const before = Date.now()
  await computer.ensureAccountComputer("user_touch", provider)
  const found = await row("user_touch")
  assert.ok(found.lastUsedAt && found.lastUsedAt.getTime() >= before - 1000)
  await db
    .update(schema.computers)
    .set({ lastUsedAt: new Date(Date.now() - days(20)) })
    .where(eq(schema.computers.userId, "user_touch"))
  await computer.touchComputer("user_touch")
  assert.ok(
    (await row("user_touch")).lastUsedAt!.getTime() >= before - 1000,
    "opening the screen restarts the retention clock"
  )
})

test("P1: a provisioning that outlives the account's bots cannot register a computer", async () => {
  const user = "user_race"
  await db
    .insert(schema.bots)
    .values({ id: "bot_user_race", userId: user, name: "Bot", job: "Helps" })
  const { provider, calls } = fakeProvider()
  let release!: () => void
  const gate = new Promise<void>((resolve) => (release = resolve))
  let started!: () => void
  const running = new Promise<void>((resolve) => (started = resolve))
  const slow = {
    ...provider,
    create: async () => {
      started()
      await gate
      return "sbx_race"
    },
  }
  const provisioning = computer.ensureAccountComputer(user, slow)
  const outcome = provisioning.then(
    (id) => ({ id }),
    (error: Error) => ({ error })
  )
  await running
  // The account's bots go while the provider is still creating the VM,
  // and the row (inserted before the create) is still there
  await db.delete(schema.bots).where(eq(schema.bots.userId, user))
  release()
  const result = await outcome
  assert.ok(
    "error" in result && /account was deleted/.test(result.error.message)
  )
  assert.deepEqual(
    calls.filter((call) => call === "remove:sbx_race"),
    ["remove:sbx_race"]
  )
  assert.equal(await computer.accountComputerId(user), null)
  assert.deepEqual(
    (await computer.listComputerOwners()).filter((o) => o.userId === user),
    []
  )
  await db.delete(schema.computers).where(eq(schema.computers.userId, user))
})

test("turn-end pause: low or spent allowance pauses, plenty or a held lease does not", async () => {
  const user = "user_low"
  const { provider, calls } = fakeProvider()
  const id = await computer.ensureAccountComputer(user, provider)
  calls.length = 0
  const run = (seconds: number | null, extra = {}) =>
    computer.pauseComputerIfLowAllowance(user, {
      provider,
      meter: async () => true,
      remainingSeconds: async () => seconds,
      ...extra,
    })
  assert.deepEqual(await run(300), { paused: false, remainingSeconds: 300 })
  assert.deepEqual(await run(null), { paused: false, remainingSeconds: null })
  assert.deepEqual(calls, [])
  assert.deepEqual(await run(60), { paused: true, remainingSeconds: 60 })
  assert.deepEqual(await run(0), { paused: true, remainingSeconds: 0 })
  assert.deepEqual(calls, [`pause:${id}`, `pause:${id}`])
  // The caller can pause at every turn's end by raising the threshold
  calls.length = 0
  assert.equal((await run(300, { thresholdSeconds: Infinity })).paused, true)
  // Another bot's turn holds the computer: leave it running
  calls.length = 0
  assert.deepEqual(await run(0, { inUse: async () => ({ name: "Ledger" }) }), {
    paused: false,
    remainingSeconds: null,
  })
  // A computer the provider no longer has needs no pause
  assert.equal((await run(0, { meter: async () => false })).paused, false)
  assert.deepEqual(calls, [])
  // No computer yet
  assert.equal(
    (await computer.pauseComputerIfLowAllowance("user_gone", { provider }))
      .paused,
    false
  )
})

test("retention deletes an expired paused computer, clears the row and is repeatable", async () => {
  const user = "user_expire"
  const { provider, calls } = fakeProvider()
  const id = await computer.ensureAccountComputer(user, provider)
  const age = (n: number) =>
    db
      .update(schema.computers)
      .set({ lastUsedAt: new Date(Date.now() - n) })
      .where(eq(schema.computers.userId, user))
  calls.length = 0

  // Recent use, a held lease, a running computer or another ID: all kept
  await age(days(29))
  assert.equal(
    await computer.expireAccountComputer(user, id, {
      confirmFree: yes,
      provider,
    }),
    false
  )
  await age(days(31))
  await db
    .update(schema.computers)
    .set({
      leaseRunKey: "ai:run_x:1",
      leaseExpiresAt: new Date(Date.now() + 60_000),
    })
    .where(eq(schema.computers.userId, user))
  assert.equal(
    await computer.expireAccountComputer(user, id, {
      confirmFree: yes,
      provider,
    }),
    false
  )
  await db
    .update(schema.computers)
    .set({ leaseRunKey: null, leaseExpiresAt: null })
    .where(eq(schema.computers.userId, user))
  assert.equal(
    await computer.expireAccountComputer(user, id, {
      confirmFree: yes,
      provider,
      isPaused: async () => false,
    }),
    false
  )
  assert.equal(
    await computer.expireAccountComputer(user, "sbx_other", {
      confirmFree: yes,
      provider,
    }),
    false
  )
  assert.deepEqual(calls, [])

  const rows = await computer.listComputerRetentionRows()
  assert.equal(rows.find((r) => r.userId === user)?.sandboxId, id)

  assert.equal(
    await computer.expireAccountComputer(user, id, {
      confirmFree: yes,
      provider,
      isPaused: async () => true,
    }),
    true
  )
  assert.deepEqual(calls, [`remove:${id}`])
  assert.equal(await computer.accountComputerId(user), null)
  assert.equal(
    (await computer.listComputerRetentionRows()).some((r) => r.userId === user),
    false
  )
  // A retry finds nothing to delete
  assert.equal(
    await computer.expireAccountComputer(user, id, {
      confirmFree: yes,
      provider,
    }),
    false
  )
  assert.deepEqual(calls, [`remove:${id}`])

  // The next use provisions a new, empty computer, which is not itself expired
  const fresh = await computer.ensureAccountComputer(user, provider)
  assert.notEqual(fresh, id)
  assert.equal(
    await computer.expireAccountComputer(user, fresh, {
      confirmFree: yes,
      provider,
    }),
    false
  )
})

// An account whose computer is expired and paused; returns what is needed to
// try deleting it
async function expiredComputer(user: string) {
  await db
    .insert(schema.bots)
    .values({ id: `bot_${user}`, userId: user, name: "Bot", job: "Helps" })
  const { provider, calls } = fakeProvider()
  const id = await computer.ensureAccountComputer(user, provider)
  await db
    .update(schema.computers)
    .set({ lastUsedAt: new Date(Date.now() - days(45)) })
    .where(eq(schema.computers.userId, user))
  calls.length = 0
  return { provider, calls, id }
}

test("retention never deletes when the fresh plan lookup fails", async () => {
  const { provider, calls, id } = await expiredComputer("user_clerk_down")
  const reports: unknown[] = []
  // Pre-filter: a failing lookup throws, so the metering step skips the account
  const retention = computer.createRetention({
    isFree: async () => {
      throw new Error("clerk down")
    },
    isPaused: async () => true,
    report: (error) => void reports.push(error),
    provider,
  })
  await assert.rejects(retention.tier("user_clerk_down"), /clerk down/)
  const row = (await retention.rows()).find(
    (r) => r.userId === "user_clerk_down"
  )!
  // Even if something called expire directly, the recheck under the lock fails
  assert.equal(await retention.expire(row), false)
  assert.equal(reports.length, 1)
  assert.deepEqual(calls, [])
  assert.equal(await computer.accountComputerId("user_clerk_down"), id)
})

test("retention keeps a computer whose owner upgraded after the pre-filter said free", async () => {
  const { provider, calls, id } = await expiredComputer("user_upgraded")
  const answers = [true, false]
  const retention = computer.createRetention({
    // First the cron's pre-filter (free), then the recheck under the lock,
    // after the upgrade (paid)
    isFree: async () => answers.shift() ?? false,
    isPaused: async () => true,
    report: () => {},
    provider,
  })
  assert.equal(await retention.tier("user_upgraded"), "free")
  const row = (await retention.rows()).find(
    (r) => r.userId === "user_upgraded"
  )!
  assert.equal(await retention.expire(row), false)
  assert.deepEqual(calls, [])
  assert.equal(await computer.accountComputerId("user_upgraded"), id)
})

test("retention deletes only when the fresh plan says free at both checks", async () => {
  const { provider, calls, id } = await expiredComputer("user_still_free")
  const asked: string[] = []
  const retention = computer.createRetention({
    isFree: async (userId) => {
      asked.push(userId)
      return true
    },
    isPaused: async () => true,
    report: () => {},
    provider,
  })
  const row = (await retention.rows()).find(
    (r) => r.userId === "user_still_free"
  )!
  assert.equal(await retention.expire(row), true)
  assert.deepEqual(calls, [`remove:${id}`])
  assert.deepEqual(asked, ["user_still_free"])
  assert.equal(await computer.accountComputerId("user_still_free"), null)
})

test("anything but a plain yes from the plan check keeps the computer", async () => {
  const { provider, calls } = await expiredComputer("user_maybe")
  const row = (await computer.listComputerRetentionRows()).find(
    (r) => r.userId === "user_maybe"
  )!
  for (const answer of [false, undefined, null, "free", 1]) {
    assert.equal(
      await computer.expireAccountComputer("user_maybe", row.sandboxId, {
        provider,
        confirmFree: (async () => answer) as unknown as () => Promise<boolean>,
      }),
      false
    )
  }
  assert.deepEqual(calls, [])
})

test("#34: a lease whose run died is released at once, and a free computer paused", async () => {
  const { provider, calls } = fakeProvider()
  const free = "user_dead"
  const paid = "user_dead_paid"
  const live = "user_live_turn"
  const ids: Record<string, string> = {}
  for (const user of [free, paid, live]) {
    ids[user] = await computer.ensureAccountComputer(user, provider)
    assert.deepEqual(
      await computer.acquireComputerLease(
        user,
        { runKey: `ai:run_${user}:0`, botId: `bot_${user}`, chatId: "chat_a1" },
        { waitMs: 0 }
      ),
      { ok: true }
    )
  }
  calls.length = 0
  const statuses: Record<string, string> = {
    // Cancelled mid-turn, as in the B12 run 12 evidence
    [`run_${free}`]: "CANCELED",
    [`run_${paid}`]: "CRASHED",
    // Between two computer calls: keeps its computer
    [`run_${live}`]: "EXECUTING",
  }
  const looked: string[] = []
  const sweep = () =>
    computer.releaseStoppedComputerLeases({
      runStatus: async (runId) => {
        looked.push(runId)
        // Other tests' turns: the lookup fails, and nothing is done on a guess
        if (!(runId in statuses)) throw new Error("run not found")
        return statuses[runId]
      },
      tier: async (userId) => (userId === free ? "free" : "paid"),
      allowance: {
        provider,
        meter: async () => true,
        remainingSeconds: async () => 250,
      },
    })

  const result = await sweep()
  assert.equal(result.released, 2)
  // Free computers pause when the turn ends, so one whose turn died does too.
  // A paid one with time left stays up, as at a normal turn end.
  assert.equal(result.paused, 1)
  assert.deepEqual(calls, [`pause:${ids[free]}`])
  assert.equal(await computer.computerInUseBy(free), null)
  assert.equal(await computer.computerInUseBy(paid), null)
  assert.equal((await computer.computerInUseBy(live))?.botId, `bot_${live}`)
  assert.ok(looked.includes(`run_${free}`))

  // Nothing is left to release, and the live turn still holds its computer
  calls.length = 0
  const again = await sweep()
  assert.equal(again.released, 0)
  assert.deepEqual(calls, [])
  assert.equal((await computer.computerInUseBy(live))?.botId, `bot_${live}`)

  // Another bot's turn took the freed computer: the dead turn's key no longer
  // names it, so nothing is released or paused under it
  await computer.acquireComputerLease(
    free,
    { runKey: "ai:run_next:0", botId: `bot_${free}`, chatId: "chat_a1" },
    { waitMs: 0 }
  )
  statuses.run_next = "EXECUTING"
  calls.length = 0
  assert.equal((await sweep()).released, 0)
  assert.deepEqual(calls, [])
  await computer.releaseComputerLease(free, "ai:run_next:0")
  await computer.releaseComputerLease(live, `ai:run_${live}:0`)
})

test("a person's lease is not a bot, and a bot cannot wait it out", async () => {
  const user = "user_human"
  await db.insert(schema.bots).values({
    id: "bot_user_human",
    userId: user,
    name: "Bot",
    job: "Helps",
  })
  await db.insert(schema.chats).values({
    id: "chat_human",
    userId: user,
    kind: "direct",
  })
  await assert.rejects(
    computer.takeHumanComputerLease(user, "chat_human"),
    /not been provisioned/
  )
  const { provider, calls } = fakeProvider()
  await computer.ensureAccountComputer(user, provider)
  const taken = await computer.takeHumanComputerLease(user, "chat_human")
  assert.equal(taken.replacedRunId, null)
  assert.equal(taken.control.owner, "you")
  assert.equal(await computer.computerInUseBy(user), null)

  const sleeps: number[] = []
  const busy = await computer.acquireComputerLease(
    user,
    { runKey: "ai:run_human:1", botId: "bot_user_human", chatId: "chat_human" },
    {
      waitMs: 60_000,
      sleep: async (ms) => {
        sleeps.push(ms)
      },
    }
  )
  assert.equal(busy.ok, false)
  if (!busy.ok) assert.equal(busy.heldBy.name, "you")
  assert.equal(sleeps.length, 0)

  await computer.releaseHumanComputerLease(user)
  assert.equal((await computer.readComputerControl(user)).owner, "none")
  await computer.acquireComputerLease(
    user,
    {
      runKey: "ai:run_agent:2",
      botId: "bot_user_human",
      chatId: "chat_human",
    },
    { waitMs: 0 }
  )
  // A request cancelled before committing cannot replace the active bot lease.
  const viewer = new AbortController()
  const takeover = computer.takeHumanComputerLease(
    user,
    "chat_human",
    undefined,
    viewer.signal
  )
  viewer.abort()
  await assert.rejects(takeover, /Open the computer before taking control/)
  assert.equal(await computer.computerLeaseHeld(user, "ai:run_agent:2"), true)
  const swapped = await computer.takeHumanComputerLease(user, "chat_human")
  assert.equal(swapped.replacedRunId, "run_agent")
  assert.equal(swapped.control.resumeAvailable, true)
  // Releasing the old key no longer matches, so the person keeps the computer.
  await computer.releaseComputerLease(user, "ai:run_agent:2")
  assert.equal((await computer.readComputerControl(user)).owner, "you")
  const kept = await computer.takeHumanComputerLease(user, "chat_human")
  assert.equal(kept.replacedRunId, null)
  assert.equal(kept.control.resumeAvailable, true)

  calls.length = 0
  assert.deepEqual(
    await computer.pauseComputerIfLowAllowance(user, {
      provider,
      meter: async () => true,
      remainingSeconds: async () => 0,
      thresholdSeconds: Infinity,
    }),
    { paused: false, remainingSeconds: null }
  )
  assert.deepEqual(calls, [])
  await computer.releaseHumanComputerLease(user, ["idle", "interrupted"])
})

test("resume is claimed once, keeps the bot, and a failed post can be retried", async () => {
  const user = "user_resume"
  await db.insert(schema.bots).values({
    id: "bot_user_resume",
    userId: user,
    name: "Bot",
    job: "Helps",
  })
  await db.insert(schema.chats).values({
    id: "chat_resume",
    userId: user,
    kind: "direct",
  })
  const { provider } = fakeProvider()
  await computer.ensureAccountComputer(user, provider)
  await computer.acquireComputerLease(
    user,
    {
      runKey: "ai:run_resume:1",
      botId: "bot_user_resume",
      chatId: "chat_resume",
    },
    { waitMs: 0 }
  )
  await computer.takeHumanComputerLease(user, "chat_watch")
  const [row] = await db
    .select({ botId: schema.computers.leaseBotId })
    .from(schema.computers)
    .where(eq(schema.computers.userId, user))
  assert.equal(row?.botId, "bot_user_resume")

  const [first, second] = await Promise.all([
    computer.claimHumanResume(user),
    computer.claimHumanResume(user),
  ])
  assert.ok(first)
  assert.ok(second)
  assert.equal(first.messageId, second.messageId)
  assert.equal(first.chatId, "chat_resume")
  assert.equal(first.botId, "bot_user_resume")
  assert.equal(first.resumingKey, second.resumingKey)

  // The wake-up is posted only after this release, so the bot can take the
  // computer. A failed post puts the interrupted lease back when it is free.
  await computer.releaseComputerLease(user, first.resumingKey)
  assert.equal((await computer.readComputerControl(user)).owner, "none")
  assert.equal(await computer.restoreHumanResume(user, first), true)
  const retried = await computer.claimHumanResume(user)
  assert.equal(retried?.messageId, first.messageId)

  await computer.releaseComputerLease(user, retried!.resumingKey)
  await computer.acquireComputerLease(
    user,
    {
      runKey: "ai:run_other:1",
      botId: "bot_user_resume",
      chatId: "chat_resume",
    },
    { waitMs: 0 }
  )
  assert.equal(await computer.restoreHumanResume(user, first), false)
  assert.equal((await computer.computerInUseBy(user))?.botId, "bot_user_resume")
  await computer.releaseComputerLease(user, "ai:run_other:1")
})
