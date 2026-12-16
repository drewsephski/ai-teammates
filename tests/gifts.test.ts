import assert from "node:assert/strict"
import { after, before, mock, test } from "node:test"
import { eq } from "drizzle-orm"

import { startTestDatabase } from "./helpers/test-db"
import { gifts, accountPlans, bots, usageEntries } from "../db/schema"
import { accountPlan, planLimits } from "../lib/billing-policy"
import { giftMessages } from "../lib/gift-policy"
import { giftRequestToken, giftToken, verifyGiftToken } from "../lib/gift-links"
import { publicBot, publicChat } from "../lib/api-shapes"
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
async function create(
  input: Partial<typeof draft> & { recipientEmail?: string } = {}
) {
  const gift = await service.createGift(
    "admin",
    { ...draft, ...input },
    { secret }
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
  await db
    .insert(bots)
    .values(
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
