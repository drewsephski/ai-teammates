import assert from "node:assert/strict"
import { after, before, mock, test } from "node:test"
import { eq } from "drizzle-orm"

import { startTestDatabase } from "./helpers/test-db"
import {
  gifts,
  accountPlans,
  bots,
  usageEntries,
  routines,
  giftCreateSchema,
  type GiftCreateInput,
} from "../db/schema"
import {
  accountPlan,
  allowedAppAccounts,
  assertAppCapacity,
  planLimits,
} from "../lib/billing-policy"
import {
  ROUTINE_LIMITS,
  ROUTINE_LIMIT_ERROR,
  PAID_ROUTINE_LIMIT_ERROR,
} from "../lib/routine-policy"
import { giftMessages } from "../lib/gift-policy"
import { giftRequestToken, giftToken, verifyGiftToken } from "../lib/gift-links"
import { publicBot, publicChat } from "../lib/api-shapes"
import { sidebarSections } from "../lib/sidebar-order"
import { isAdminUser } from "../lib/admin-policy"

let database: Awaited<ReturnType<typeof startTestDatabase>>
let db: typeof import("../db").db
let service: typeof import("../services/gifts")
let usage: typeof import("../lib/usage")
const secret = "a".repeat(45)
const draft = {
  recipientName: "Recipient",
  senderName: "Sender",
  message: "Personal message",
  months: 3,
  linkDays: 1,
  aiDollars: 2.75,
  computerHours: 0.5,
  bots: ["Researcher", "Writer", "Partner"].map((name) => ({
    name,
    job: "Test role",
    roleId: "",
    note: "Private instructions",
  })),
}
const deps = {
  secret,
  verifiedEmails: async () => [],
  getPlan: async () => accountPlan([]),
  afterResponse: () => {},
}
async function create(input: Partial<GiftCreateInput> = {}, now?: number) {
  const gift = await service.createGift(
    "admin",
    { ...draft, ...input },
    { secret, now }
  )
  const url = new URL(gift.link)
  assert.equal(url.pathname, "/gift/" + gift.id)
  assert.equal(url.search, "")
  const token = gift.id + "." + url.hash.slice(1)
  assert.equal(verifyGiftToken(token, secret), gift.id)
  return { ...gift, token }
}
before(async () => {
  database = await startTestDatabase()
  ;({ db } = await import("../db"))
  service = await import("../services/gifts")
  usage = await import("../lib/usage")
})
after(async () => database?.stop())

test("only an explicit staff role permits administration", () => {
  for (const value of [
    null,
    {},
    { role: true },
    { role: "Admin" },
    { admin: true },
  ])
    assert.equal(isAdminUser({ publicMetadata: value }), false)
  assert.equal(isAdminUser({ publicMetadata: { role: "admin" } }), true)
})

test("one account wins a contested gift, with one prepared team visible through the mobile contract", async () => {
  const gift = await create()
  const accounts = ["claim-a", "claim-b"]
  const queue: (() => Promise<void>)[] = []
  const options = {
    ...deps,
    afterResponse: (work: () => Promise<void>) => queue.push(work),
  }
  const results = await Promise.all(
    accounts.map((user) => service.claimGift(user, gift.token, options))
  )
  assert.equal(results.filter((r) => r.ok).length, 1)
  const owner = accounts[results.findIndex((r) => r.ok)]
  const other = accounts.find((user) => user !== owner)!
  assert.deepEqual(
    results.find((r) => !r.ok),
    { ok: false, error: giftMessages.claimed }
  )
  assert.deepEqual(await service.previewGift(gift.token, other, { secret }), {
    state: "claimed",
  })
  assert.equal(
    (await service.previewGift(gift.token, owner, { secret })).state,
    "yours"
  )
  assert.ok((await service.claimGift(owner, gift.token, options)).ok)
  assert.equal(queue.length, 3)
  const { listBots } = await import("../services/bots")
  const { listChats } = await import("../services/chats")
  const owned = (await listBots(owner)).map(publicBot)
  assert.deepEqual(
    owned.map((b) => b.name).sort(),
    draft.bots.map((b) => b.name).sort()
  )
  assert.ok(
    owned.every(
      (b) =>
        b.setupComplete &&
        b.instructions?.includes("Private instructions") &&
        !("userId" in b)
    )
  )
  const chats = (await listChats(owner)).map(publicChat)
  assert.equal(chats.length, 3)
  assert.equal(new Set(chats.flatMap((c) => c.bots.map((b) => b.id))).size, 3)
  assert.deepEqual(await listBots(other), [])
  assert.deepEqual(await listChats(other), [])
  await db.delete(bots).where(eq(bots.userId, owner))
  assert.ok((await service.claimGift(owner, gift.token, options)).ok)
  assert.deepEqual(await listBots(owner), [])
  assert.equal(queue.length, 3)
})

test("reopening and retrying a gift return the saved mobile chats in gift order and respect deletions", async () => {
  const owner = "returning-owner"
  const gift = await create()
  const result = await service.claimGift(owner, gift.token, deps)
  assert.ok(result.ok && result.chatId)
  const { listChats } = await import("../services/chats")
  const { listBots, deleteBot } = await import("../services/bots")
  const sidebar = sidebarSections(
    await listChats(owner),
    await listBots(owner),
    []
  )
  const conversations = sidebar.conversations.map(publicChat)
  assert.equal(conversations.length, draft.bots.length)
  const first = conversations.find((chat) => chat.id === result.chatId)
  const second = conversations.find((chat) => chat.bots[0].name === "Writer")
  assert.ok(first && second)
  assert.equal(first.bots[0].name, "Researcher")
  const reopen = () => service.previewGift(gift.token, owner, { secret })
  const view = await reopen()
  assert.ok(view.state === "yours")
  assert.equal(view.chatId, result.chatId)
  assert.deepEqual(
    view.bots.map((bot) => bot.name),
    draft.bots.map((bot) => bot.name)
  )
  assert.doesNotMatch(JSON.stringify(view), /Private instructions/)
  assert.deepEqual(await service.previewGift(gift.token, null, { secret }), {
    state: "claimed",
  })
  assert.deepEqual(await service.claimGift(owner, gift.token, deps), result)

  const erase = async () => {}
  await deleteBot(owner, first.bots[0].id, erase)
  await db
    .update(bots)
    .set({ name: "Editor" })
    .where(eq(bots.id, second.bots[0].id))
  const updated = await reopen()
  assert.ok(updated.state === "yours")
  assert.equal(updated.chatId, second.id)
  assert.deepEqual(
    updated.bots.map((bot) => bot.name),
    ["Editor", "Partner"]
  )
  assert.deepEqual(await service.claimGift(owner, gift.token, deps), {
    ...result,
    chatId: second.id,
  })
  for (const bot of await listBots(owner)) await deleteBot(owner, bot.id, erase)
  const empty = await reopen()
  assert.ok(empty.state === "yours")
  assert.equal(empty.chatId, null)
  assert.deepEqual(empty.bots, [])
  assert.deepEqual(await listChats(owner), [])
})

test("revoking a gift restricts the larger team but keeps all apps available", async () => {
  const userId = "large-gift"
  await db
    .insert(accountPlans)
    .values({ userId, tier: "free", checkedAt: new Date() })
  const starters = Array.from({ length: planLimits.paid.bots - 1 }, (_, i) => ({
    ...draft.bots[0],
    name: `Starter ${i + 1}`,
  }))
  const gift = await create({ bots: starters })
  assert.ok((await service.claimGift(userId, gift.token, deps)).ok)

  const { createBot, listBots } = await import("../services/bots")
  const { assertBotAccess } = await import("../lib/teammates")
  const result = await createBot(
    { userId, has: () => false },
    { requestId: "extra-bot" },
    undefined,
    deps.afterResponse
  )
  assert.ok(result.ok)
  assert.equal((await listBots(userId)).length, planLimits.paid.bots)
  await assertBotAccess(userId, result.bot.id)

  const apps = ["gmail", "slack", "github", "notion"].map((toolkit) => ({
    toolkit,
  }))
  const plan = await usage.getAccountPlan(userId)
  assertAppCapacity(plan.tier, apps.slice(0, 3), "notion")
  assert.deepEqual(allowedAppAccounts(plan.tier, apps), apps)

  await service.revokeGift(gift.id)
  const reverted = await usage.getAccountPlan(userId)
  assert.equal(reverted.tier, "free")
  assertAppCapacity(reverted.tier, apps.slice(0, 3), "notion")
  assert.deepEqual(allowedAppAccounts(reverted.tier, apps), apps)
  await assert.rejects(assertBotAccess(userId, result.bot.id), /free plan/)
})

test("a failed second insert leaves the card and team untouched, even on refresh", async () => {
  const gift = await create()
  const user = "retry"
  await database.pool.query(
    "alter table bots add constraint test_failure check (name <> 'Writer') not valid"
  )
  try {
    await assert.rejects(
      service.claimGift(user, gift.token, deps),
      /Failed query/
    )
    assert.equal(
      (await service.previewGift(gift.token, user, { secret })).state,
      "available"
    )
    assert.equal(
      (await db.select().from(bots).where(eq(bots.userId, user))).length,
      0
    )
    assert.equal(
      (
        await database.pool.query(
          "select count(*)::int n from chats where user_id=$1",
          [user]
        )
      ).rows[0].n,
      0
    )
  } finally {
    await database.pool.query("alter table bots drop constraint test_failure")
  }
  const replies = await Promise.all(
    [1, 2].map(() => service.claimGift(user, gift.token, deps))
  )
  assert.ok(replies.every((r) => r.ok))
  assert.equal(
    (await db.select().from(bots).where(eq(bots.userId, user))).length,
    3
  )
})

test("two cards for one account cannot overlap, including simultaneous claims", async () => {
  const cards = await Promise.all([create({ bots: [] }), create({ bots: [] })])
  const result = await Promise.all(
    cards.map((g) => service.claimGift("double", g.token, deps))
  )
  assert.equal(result.filter((r) => r.ok).length, 1)
  assert.deepEqual(
    result.find((r) => !r.ok),
    { ok: false, error: giftMessages.hasGift }
  )
})

test("verified email, fresh paid plan, revocation and expiration gate every claim", async () => {
  const gift = await create({ recipientEmail: "only@example.com" })
  const view = await service.previewGift(gift.token, null, { secret })
  assert.ok(
    view.state === "available" && view.emailHint === "o••••@example.com"
  )
  assert.doesNotMatch(JSON.stringify(view), /only@|instructions|createdBy/)
  const user = "restricted"
  assert.deepEqual(await service.claimGift(user, gift.token, deps), {
    ok: false,
    error: giftMessages.wrongEmail,
  })
  const verified = { ...deps, verifiedEmails: async () => ["Only@Example.com"] }
  assert.deepEqual(
    await service.claimGift(user, gift.token, {
      ...verified,
      getPlan: async (id, options) => {
        assert.equal(id, user)
        assert.equal(options?.fresh, true)
        return { ...accountPlan([]), tier: "paid" }
      },
    }),
    { ok: false, error: giftMessages.hasPro }
  )
  assert.deepEqual(
    await service.claimGift(user, gift.token, {
      ...verified,
      now: gift.expiresAt.getTime(),
    }),
    { ok: false, error: giftMessages.expired }
  )
  assert.deepEqual(
    await service.claimGift(user, gift.token, {
      ...verified,
      getPlan: async () => {
        await service.revokeGift(gift.id)
        return accountPlan([])
      },
    }),
    { ok: false, error: giftMessages.revoked }
  )
  assert.deepEqual(await service.previewGift(gift.token, user, { secret }), {
    state: "revoked",
  })
})

test("usage, worker, and Clerk feature fallback see claim, allowance rollover, paid precedence and immediate downgrade", async () => {
  const userId = "usage-account"
  const { hasBotAccess } = await import("../services/caller")
  const caller = { userId, has: () => false }
  await db
    .insert(accountPlans)
    .values({ userId, tier: "free", checkedAt: new Date() })
  assert.equal(await hasBotAccess(caller), false)
  const gift = await create({ bots: [] })
  const now = Date.now()
  const day = 86400000
  const result = await service.claimGift(userId, gift.token, {
    ...deps,
    now: now - 36 * day,
  })
  assert.ok(result.ok)
  await db.insert(usageEntries).values([
    {
      userId,
      kind: "ai",
      amount: 1500000,
      idempotencyKey: "earlier",
      createdAt: new Date(now - 30 * day),
    },
    {
      userId,
      kind: "ai",
      amount: 50000,
      idempotencyKey: "current",
      createdAt: new Date(now - 1000),
    },
  ])
  assert.equal(await hasBotAccess(caller), true)
  const current = await usage.getUsage(userId)
  assert.equal(current.tier, "paid")
  assert.equal(current.remaining.ai, 2700000)
  assert.equal(current.remaining.sandbox, 1800)
  assert.equal(current.gift?.id, gift.id)
  const { getUsageSummary } = await import("../services/usage")
  const offline = mock.method(globalThis, "fetch", async () => {
    throw new Error("offline")
  })
  try {
    const body = JSON.parse(JSON.stringify(await getUsageSummary(userId)))
    assert.equal(body.tier, "paid")
    assert.equal(body.limits.ai, 2750000)
    assert.equal(body.remaining.sandbox, 1800)
    assert.ok(Date.parse(body.period.end) > now)
    assert.ok(!("gift" in body))
  } finally {
    offline.mock.restore()
  }
  await db
    .update(accountPlans)
    .set({ tier: "paid", periodEnd: new Date(now + day) })
    .where(eq(accountPlans.userId, userId))
  usage.forgetAccountPlan(userId)
  assert.deepEqual((await usage.getUsage(userId)).limits, planLimits.paid)
  await db
    .update(accountPlans)
    .set({ tier: "free" })
    .where(eq(accountPlans.userId, userId))
  usage.forgetAccountPlan(userId)
  assert.equal((await usage.getUsage(userId)).gift?.id, gift.id)
  // Simulate revocation in another process, with no local cache eviction.
  await db
    .update(gifts)
    .set({ revokedAt: new Date() })
    .where(eq(gifts.id, gift.id))
  assert.equal((await usage.getUsage(userId)).tier, "free")
  assert.equal(await hasBotAccess(caller), false)
})

test("an ended gift cannot be replayed or create bots", async () => {
  const card = await create({ months: 1, bots: [] })
  const user = "ended"
  const now = Date.now() - 40 * 86400000
  assert.ok((await service.claimGift(user, card.token, { ...deps, now })).ok)
  assert.deepEqual(await service.claimGift(user, card.token, deps), {
    ok: false,
    error: giftMessages.ended,
  })
  const view = await service.previewGift(card.token, user, { secret })
  assert.ok(view.state === "yours" && view.ended)
})

test("signature cookies are scoped to a card and never authorize other IDs", async () => {
  const gift = await create()
  const other = await create()
  assert.equal(giftRequestToken(other.id, gift.token), "")
  assert.equal(giftRequestToken(gift.id), "")
  assert.equal(
    giftRequestToken(gift.id, gift.token),
    giftToken(gift.id, secret)
  )
  assert.equal(giftRequestToken(gift.token), gift.token)
})

test("signatures stay out of telemetry, including Clerk redirects and navigation breadcrumbs", async () => {
  const { isGiftUrl, filterGiftLog, redactGiftSpan } =
    await import("../lib/gift-privacy")
  const { redactChatGPTEvent } = await import("../lib/chatgpt-telemetry")
  const { link, token } = await create()
  for (const url of [
    link,
    "/admin/gifts",
    "/sign-up?redirect_url=%252Fgift%252F" + token,
  ]) {
    assert.ok(isGiftUrl(url))
    assert.equal(filterGiftLog({ message: "error", attributes: { url } }), null)
    assert.deepEqual(
      redactGiftSpan({ name: "GET", attributes: { url } }).attributes,
      {}
    )
    assert.ok(
      !JSON.stringify(
        redactChatGPTEvent({
          request: { url, data: "private", cookies: { token } },
        })
      ).includes("private")
    )
    assert.deepEqual(
      redactChatGPTEvent({ breadcrumbs: [{ data: { from: url } }] })
        .breadcrumbs,
      []
    )
  }
  assert.ok(!isGiftUrl("/workspace"))
})

test("only a valid fragment sets a short-lived, restricted gift cookie", async () => {
  const { POST } = await import("../app/gift/[token]/open/route")
  const gift = await create()
  const initial = process.env.GIFT_LINK_SECRET
  process.env.GIFT_LINK_SECRET = secret
  const open = (body: string, header = true) =>
    POST(
      new Request(gift.link.split("#")[0] + "/open", {
        method: "POST",
        headers: header ? { "X-Krafty-Gift": "open" } : {},
        body,
      }),
      { params: Promise.resolve({ token: gift.id }) }
    )
  try {
    const signature = gift.token.split(".")[1]
    assert.equal((await open(signature, false)).status, 400)
    assert.equal((await open(signature + "a")).status, 400)
    assert.equal((await open("a".repeat(22))).status, 404)
    const response = await open(signature)
    assert.equal(response.status, 204)
    const cookie = response.headers.get("set-cookie")!
    assert.ok(cookie.includes("Path=/gift/" + gift.id))
    assert.ok(cookie.includes("HttpOnly") && cookie.includes("Max-Age=3600"))
    assert.match(cookie, /SameSite=lax/i)
    assert.equal(response.headers.get("cache-control"), "private, no-store")
    assert.equal(await response.text(), "")
  } finally {
    if (initial === undefined) delete process.env.GIFT_LINK_SECRET
    else process.env.GIFT_LINK_SECRET = initial
  }
})

test("a team without room for every starter keeps its gift unclaimed", async () => {
  const userId = "full"
  await db.insert(bots).values(
    Array.from({ length: planLimits.paid.bots - 1 }, (_, i) => ({
      userId,
      id: "existing-" + i,
      name: "Bot " + i,
      job: "Test",
    }))
  )
  const card = await create()
  assert.deepEqual(await service.claimGift(userId, card.token, deps), {
    ok: false,
    error: giftMessages.capacity,
  })
  assert.equal(
    (await service.previewGift(card.token, userId, { secret })).state,
    "available"
  )
})

const weekly = {
  title: "Saturday reading",
  prompt: "Find one excellent essay",
  schedule: { kind: "daily" as const, time: "09:00", days: [6] },
}
const scheduled = [
  { ...draft.bots[0], routine: weekly },
  { ...draft.bots[1], routine: { ...weekly, title: "Other reading" } },
  draft.bots[2],
]
const routineChoice = { timezone: "America/Chicago", enabled: true }

async function giftOpening(
  userId: string,
  enabled: boolean,
  failDeferred = false
) {
  const { startChatSession } = await import("../services/chats")
  const { botSetupMessageId } = await import("../lib/bot-setup-tools")
  const { botOpeningPrompt } = await import("../lib/bot-opening")
  type Greet = typeof import("../lib/bot-setup-session").startBotSetupSession
  const queue: (() => Promise<void>)[] = []
  const openings: Parameters<Greet>[] = []
  const greet: Greet = async (...args) => {
    openings.push(args)
    return { publicAccessToken: "test" }
  }
  const { token } = await create({ bots: [scheduled[0]] })
  const claim = () =>
    service.claimGift(userId, token, {
      ...deps,
      routineChoice: { ...routineChoice, enabled },
      afterResponse: (work) => queue.push(work),
      greet: async (...args) => {
        const result = await greet(...args)
        if (failDeferred) throw new Error("Failed before append")
        return result
      },
    })
  const result = await claim()
  assert.ok(result.ok && result.chatId)
  const { chatId } = result
  await db
    .insert(accountPlans)
    .values({ userId, tier: "free", checkedAt: new Date() })
  const open = () =>
    startChatSession(
      { userId, has: () => false },
      { chatId, clientData: {} },
      undefined,
      { greet }
    )
  const compare = () => {
    assert.equal(openings.length, 2)
    const messages = openings.map(([id, bot, firstName, brief]) => {
      assert.equal(id, chatId)
      assert.deepEqual(brief, {
        title: weekly.title,
        schedule: "Sat at 9am",
        enabled,
      })
      return {
        id: botSetupMessageId(bot.id),
        prompt: botOpeningPrompt(bot, firstName, brief),
      }
    })
    assert.deepEqual(messages[0], messages[1])
  }
  return { claim, queue, open, compare, openings }
}

for (const enabled of [true, false]) {
  test(`opening a gift first matches the deferred greeting (enabled: ${enabled})`, async () => {
    const { claim, queue, open, compare } = await giftOpening(
      `open-${enabled}`,
      enabled
    )
    await open()
    assert.ok((await claim()).ok)
    assert.equal(queue.length, 1)
    await queue[0]()
    compare()
  })
}

test("opening a gift after a failed append retries the same paused greeting", async () => {
  const { queue, open, compare } = await giftOpening(
    "failed-opening",
    false,
    true
  )
  await queue[0]()
  await open()
  compare()
})

test("gift opening uses the edited routine and ignores expired or deleted originals", async () => {
  const userId = "edited-opening"
  const { open, openings } = await giftOpening(userId, true)
  const [row] = await db
    .select()
    .from(routines)
    .where(eq(routines.userId, userId))
  await db.insert(routines).values({
    ...weekly,
    userId,
    botId: row.botId,
    chatId: row.chatId,
    title: "Unrelated",
    timezone: row.timezone,
  })
  const original = eq(routines.id, row.id)
  await db.update(routines).set({ title: "Edited" }).where(original)
  await open()
  assert.deepEqual(openings[0][3], {
    title: "Edited",
    schedule: "Sat at 9am",
    enabled: true,
  })
  await db
    .update(routines)
    .set({
      schedule: {
        ...weekly.schedule,
        series: { start: "2000-01-01", questions: ["Past?"] },
      },
    })
    .where(original)
  await open()
  assert.equal(openings[1][3], undefined)
  await db.delete(routines).where(original)
  await open()
  assert.equal(openings[2][3], undefined)
})

test("gift schedules are recurring local times, never events or malformed tasks", () => {
  for (const patch of [
    { title: "   " },
    { prompt: "" },
    { prompt: "x".repeat(2001) },
    { schedule: { ...weekly.schedule, days: [] } },
    { schedule: { ...weekly.schedule, time: "24:01" } },
    {
      schedule: {
        ...weekly.schedule,
        series: { start: "2027-03-07", questions: ["Wrong weekday?"] },
      },
    },
    {
      schedule: {
        ...weekly.schedule,
        series: { start: "2027-03-06", questions: [] },
      },
    },
    {
      schedule: {
        ...weekly.schedule,
        series: { start: "2027-03-06", questions: ["  "] },
      },
    },
    { schedule: { kind: "interval", hours: 1 } },
    {
      schedule: {
        kind: "event",
        trigger: "GMAIL_NEW_GMAIL_MESSAGE",
        accountId: "other",
      },
    },
  ]) {
    assert.equal(
      giftCreateSchema.safeParse({
        ...draft,
        bots: [{ ...draft.bots[0], routine: { ...weekly, ...patch } }],
      }).success,
      false
    )
  }
})

test("one claim binds each schedule to its owner's bot and direct chat, even on simultaneous retries", async () => {
  const now = Date.parse("2026-12-25T18:00Z")
  const card = await create({ bots: scheduled }, now)
  const user = "weekly"
  const preview = await service.previewGift(card.token, null, { secret, now })
  assert.ok(preview.state === "available")
  assert.deepEqual(preview.bots[0].routine, {
    title: weekly.title,
    schedule: weekly.schedule,
  })
  assert.doesNotMatch(
    JSON.stringify(preview),
    /excellent essay|Private instructions/
  )
  for (const choice of [
    undefined,
    { ...routineChoice, timezone: "bad-zone" },
  ]) {
    assert.deepEqual(
      await service.claimGift(user, card.token, {
        ...deps,
        now,
        routineChoice: choice,
      }),
      { ok: false, error: giftMessages.routineChoice }
    )
  }
  const queue: (() => Promise<void>)[] = []
  const openings: unknown[] = []
  const options = {
    ...deps,
    now,
    routineChoice,
    afterResponse: (work: () => Promise<void>) => queue.push(work),
    greet: async (
      ...args: Parameters<
        typeof import("../lib/bot-setup-session").startBotSetupSession
      >
    ) => {
      openings.push(args[3])
      return { publicAccessToken: "test" }
    },
  }
  const results = await Promise.all(
    [1, 2].map(() => service.claimGift(user, card.token, options))
  )
  assert.ok(results.every((result) => result.ok))
  await Promise.all(queue.map((run) => run()))
  assert.deepEqual(openings[0], {
    title: weekly.title,
    schedule: "Sat at 9am",
    enabled: true,
  })
  assert.equal(queue.length, 3)
  const { listRoutines } = await import("../services/routines")
  const { listChats } = await import("../services/chats")
  const chats = await listChats(user)
  const rows = await listRoutines(user)
  assert.equal(rows.length, 2)
  assert.equal(new Set(rows.map((row) => row.botId)).size, 2)
  for (const row of rows) {
    assert.equal(row.enabled, true)
    assert.equal(row.timezone, routineChoice.timezone)
    assert.equal(row.nextRunAt?.toISOString(), "2026-12-26T15:00:00.000Z")
    assert.equal(row.prompt, weekly.prompt)
    assert.equal(
      chats.find((chat) => chat.id === row.chatId)?.bots[0].id,
      row.botId
    )
  }
  assert.deepEqual(await listRoutines("other-weekly"), [])
  await db.delete(routines).where(eq(routines.userId, user))
  assert.ok((await service.claimGift(user, card.token, options)).ok)
  assert.deepEqual(await listRoutines(user), [])
})

test("a routine failure rolls back the gift, then a paused claim cannot be activated by replay", async () => {
  const card = await create({ bots: scheduled })
  const user = "paused"
  await database.pool.query(
    "alter table routines add constraint fail_routine check (title <> 'Other reading') not valid"
  )
  try {
    await assert.rejects(
      service.claimGift(user, card.token, { ...deps, routineChoice }),
      /Failed query/
    )
    assert.equal(
      (await service.previewGift(card.token, user, { secret })).state,
      "available"
    )
    assert.deepEqual(
      await db.select().from(bots).where(eq(bots.userId, user)),
      []
    )
    assert.deepEqual(
      await db.select().from(routines).where(eq(routines.userId, user)),
      []
    )
  } finally {
    await database.pool.query(
      "alter table routines drop constraint fail_routine"
    )
  }
  assert.ok(
    (
      await service.claimGift(user, card.token, {
        ...deps,
        routineChoice: { ...routineChoice, enabled: false },
      })
    ).ok
  )
  await service.claimGift(user, card.token, { ...deps, routineChoice })
  const rows = await db.select().from(routines).where(eq(routines.userId, user))
  assert.equal(rows.length, 2)
  assert.ok(rows.every((row) => !row.enabled && row.nextRunAt === null))
})

async function existingTeammate(userId: string) {
  const { insertTeammate } = await import("../lib/teammates")
  const botId = `bot_${userId}`
  const chatId = `chat_${userId}`
  await db.transaction((tx) =>
    insertTeammate(
      tx,
      userId,
      { name: "Test", job: "Read", instructions: null },
      { botId, chatId },
      true
    )
  )
  return { botId, chatId }
}

test("the paid routine limit applies to the entire gift", async () => {
  const card = await create({ bots: scheduled })
  const userId = "full-routines"
  const { botId, chatId } = await existingTeammate(userId)
  await db.insert(routines).values(
    Array.from({ length: ROUTINE_LIMITS.paid - 1 }, () => ({
      ...weekly,
      userId,
      botId,
      chatId,
      timezone: "UTC",
      enabled: false,
    }))
  )
  assert.deepEqual(
    await service.claimGift(userId, card.token, { ...deps, routineChoice }),
    { ok: false, error: giftMessages.routineCapacity }
  )
  assert.equal(
    (await service.previewGift(card.token, userId, { secret })).state,
    "available"
  )
})

test("a gift competing with ordinary creation fits in full or stays unclaimed", async () => {
  const { createRoutine, listRoutines } = await import("../lib/routines")
  const card = await create({
    bots: Array.from({ length: 48 }, (_, i) => ({
      ...draft.bots[0],
      name: `Reader ${i}`,
      routine: weekly,
    })),
  })
  const userId = "race-gift"
  const { botId } = await existingTeammate(userId)
  await db
    .insert(accountPlans)
    .values({ userId, tier: "free", checkedAt: new Date() })
  const add = (requestId: string) =>
    createRoutine(userId, { ...weekly, botId, timezone: "UTC", requestId })
  await add("one")
  await add("two")
  const [normal, claim] = await Promise.allSettled([
    add("three"),
    service.claimGift(userId, card.token, { ...deps, routineChoice }),
  ])
  assert.equal(claim.status, "fulfilled")
  const rows = await listRoutines(userId)
  const team = await db
    .select({ id: bots.id })
    .from(bots)
    .where(eq(bots.userId, userId))
  if (claim.value.ok) {
    assert.equal(normal.status, "rejected")
    assert.ok(
      [ROUTINE_LIMIT_ERROR, PAID_ROUTINE_LIMIT_ERROR].includes(
        normal.reason.message
      )
    )
    assert.equal(rows.length, 50)
    assert.equal(team.length, 49)
  } else {
    assert.equal(claim.value.error, giftMessages.routineCapacity)
    assert.equal(normal.status, "fulfilled")
    assert.equal(rows.length, 3)
    assert.equal(team.length, 1)
    assert.equal(
      (await service.previewGift(card.token, userId, { secret })).state,
      "available"
    )
  }
})

test("claiming after the last slot saves every bot and only future schedules", async () => {
  const cutoff = Date.parse("2027-03-21T22:00Z")
  const final = {
    ...weekly,
    title: "Sunday series",
    schedule: {
      kind: "daily" as const,
      days: [0],
      time: "17:00",
      series: { start: "2027-03-21", questions: ["Private?"] },
    },
  }
  for (const mixed of [false, true]) {
    for (const enabled of [true, false]) {
      const owner = `stale-${mixed}-${enabled}`
      const starters = [
        { ...draft.bots[0], routine: final },
        ...(mixed ? [{ ...draft.bots[1], routine: weekly }] : []),
      ]
      const card = await create({ bots: starters }, cutoff - 1000)
      const preview = await service.previewGift(card.token, null, {
        secret,
        now: cutoff - 1,
      })
      assert.ok(preview.state === "available")
      assert.equal(preview.bots[0].routine?.lastDate, "2027-03-21")
      if (mixed) assert.equal(preview.bots[1].routine?.lastDate, undefined)
      const result = await service.claimGift(owner, card.token, {
        ...deps,
        now: cutoff + 1,
        routineChoice: { ...routineChoice, enabled },
      })
      assert.ok(result.ok)
      const team = await db.select().from(bots).where(eq(bots.userId, owner))
      assert.equal(team.length, starters.length)
      const rows = await db
        .select()
        .from(routines)
        .where(eq(routines.userId, owner))
      assert.equal(rows.length, mixed ? 1 : 0)
      if (mixed) {
        assert.equal(rows[0].title, weekly.title)
        assert.equal(rows[0].enabled, enabled)
        assert.equal(!!rows[0].nextRunAt, enabled)
      }
    }
  }
})

test("weekly questions follow shared calendar dates across late claims, DST and the last run", async () => {
  const { runRoutine, listRoutines } = await import("../lib/routines")
  const { planDueRun, weeklyQuestion } = await import("../lib/routine-policy")
  const questions = ["One?", "Two?", "Three?"]
  const schedule = {
    kind: "daily" as const,
    days: [0],
    time: "17:00",
    series: { start: "2027-03-07", questions },
  }
  const routine = {
    title: "Sunday discussion",
    prompt: "Give one example.",
    schedule,
  }
  const bots = [{ ...draft.bots[0], routine }]
  const start = Date.parse("2027-03-05T12:00Z")
  const due = new Date("2027-03-14T22:00Z")
  const posts: string[] = []
  for (const [i, now] of [
    start,
    Date.parse("2027-03-10T12:00Z"),
    Date.parse("2027-03-22T12:00Z"),
  ].entries()) {
    const card = await create({ bots, linkDays: 30 }, start)
    const owner = "discussion-" + i
    const preview = await service.previewGift(card.token, null, { secret, now })
    assert.ok(preview.state === "available")
    assert.equal(preview.bots[0].routine?.weeks, 3)
    assert.equal(preview.bots[0].routine?.lastDate, "2027-03-21")
    assert.doesNotMatch(
      JSON.stringify(preview),
      /One\?|Two\?|Three\?|Give one example\./
    )
    assert.ok(
      (
        await service.claimGift(owner, card.token, {
          ...deps,
          now,
          routineChoice,
        })
      ).ok
    )
    const rows = await db
      .select()
      .from(routines)
      .where(eq(routines.userId, owner))
    if (i === 2) {
      assert.equal(rows.length, 0)
      continue
    }
    assert.equal(rows.length, 1)
    const [row] = rows
    assert.doesNotMatch(JSON.stringify(await listRoutines(owner)), /Three\?/)
    if (i === 0) {
      assert.equal(row.nextRunAt?.toISOString(), "2027-03-07T23:00:00.000Z")
      const missed = planDueRun(
        row,
        row.nextRunAt!,
        new Date("2027-03-10T12:00Z")
      )
      assert.equal(missed.action, "missed")
      assert.deepEqual(missed.next, due)
    } else assert.deepEqual(row.nextRunAt, due)
    const last = planDueRun(row, due, due).next!
    assert.equal(last.toISOString(), "2027-03-21T22:00:00.000Z")
    assert.equal(planDueRun(row, last, last).next, null)
    assert.equal(
      weeklyQuestion(row.schedule, row.timezone, new Date(start)),
      null
    )
    assert.equal(
      weeklyQuestion(row.schedule, row.timezone, new Date("2027-03-28T22:00Z")),
      null
    )
    await runRoutine(row, due, {
      check: async () => undefined,
      post: async (_chat, message) => {
        assert.match(message.text, /Two\?/)
        assert.doesNotMatch(message.text, /One\?|Three\?/)
        posts.push(message.displayPrompt!)
      },
    })
  }
  assert.deepEqual(posts, Array(2).fill("Sunday discussion\n\nTwo?"))
})

for (const lesson of ["nursing", "occupational-therapy"] as const) {
  test(`a claimed ${lesson} lesson posts its local tip before the quiz even after a time edit`, async () => {
    const { runRoutine, updateRoutine } = await import("../lib/routines")
    const { giftLesson } = await import("../lib/gift-lessons")
    const owner = `${lesson}-lesson`
    const routine = {
      title: "Two minutes",
      prompt: "Ask one question.",
      schedule: {
        kind: "daily" as const,
        time: "08:00",
        days: [0, 1, 2, 3, 4, 5, 6],
        lesson,
      },
    }
    const { token } = await create({ bots: [{ ...draft.bots[0], routine }] })
    assert.ok(
      (await service.claimGift(owner, token, { ...deps, routineChoice })).ok
    )
    const read = async () =>
      (await db.select().from(routines).where(eq(routines.userId, owner)))[0]
    const initial = await read()
    const edited = await updateRoutine(owner, initial.id, {
      schedule: { kind: "daily", days: [1, 2], time: "09:00" },
    })
    assert.deepEqual(edited.schedule, {
      kind: "daily",
      days: [1, 2],
      time: "09:00",
    })
    const row = await read()
    const due = new Date("2026-12-21T15:00Z")
    const { displayPrompt } = giftLesson(lesson, due, routineChoice.timezone)
    const posted: string[] = []
    assert.equal(
      await runRoutine(row, due, {
        check: async () => undefined,
        post: async (_chat, message) => {
          posted.push(message.displayPrompt!)
          assert.ok(message.text.includes(displayPrompt))
          assert.ok(message.text.includes(routine.prompt))
          assert.match(message.text, /askUser.*three/)
          assert.doesNotMatch(
            message.text,
            /Patient communication|finish with a short report/
          )
        },
      }),
      "started"
    )
    assert.deepEqual(posted, [displayPrompt])
  })
}
