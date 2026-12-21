import assert from "node:assert/strict"
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import { after, before, test } from "node:test"
import { and, eq, inArray } from "drizzle-orm"
import { NextRequest } from "next/server"

import { startTestDatabase } from "./helpers/test-db"

// Contract: account B can never read or change account A's data through the
// services /api/v1 calls with the session's userId. Runs against an
// in-memory Postgres with the real schema and queries. Every attempt below is
// rejected by the owner check before any provider (Trigger.dev, E2B,
// Composio) is reached, so none is configured.

const A = "user_a"
const B = "user_b"
const caller = (userId: string) => ({ userId, has: () => true })

let database: Awaited<ReturnType<typeof startTestDatabase>>
let db: typeof import("../db").db
let schema: typeof import("../db/schema")
let chats: typeof import("../services/chats")
let bots: typeof import("../services/bots")
let fantasy: typeof import("../services/fantasy-football")
let memory: typeof import("../services/memory")
let connectors: typeof import("../services/connectors")
let reports: typeof import("../services/ai-content-reports")

const embedding = () => Array.from({ length: 1024 }, () => 0.01)

before(async () => {
  database = await startTestDatabase()
  ;({ db } = await import("../db"))
  schema = await import("../db/schema")
  chats = await import("../services/chats")
  bots = await import("../services/bots")
  fantasy = await import("../services/fantasy-football")
  memory = await import("../services/memory")
  connectors = await import("../services/connectors")
  reports = await import("../services/ai-content-reports")

  await db.insert(schema.bots).values([
    { id: "bot_a1", userId: A, name: "Quill", job: "Writer" },
    { id: "bot_a2", userId: A, name: "Ledger", job: "Analyst" },
    { id: "bot_b1", userId: B, name: "Scout", job: "Researcher" },
    { id: "bot_b2", userId: B, name: "Atlas", job: "Planner" },
  ])
  await db.insert(schema.chats).values([
    { id: "chat_a1", userId: A, kind: "direct", lastMessagePreview: "hi" },
    { id: "group_a", userId: A, kind: "group", name: "A team" },
    { id: "chat_b1", userId: B, kind: "direct" },
    { id: "group_b", userId: B, kind: "group", name: "B team" },
  ])
  await db.insert(schema.chatMembers).values([
    { chatId: "chat_a1", botId: "bot_a1" },
    { chatId: "group_a", botId: "bot_a1" },
    { chatId: "group_a", botId: "bot_a2" },
    { chatId: "chat_b1", botId: "bot_b1" },
    { chatId: "group_b", botId: "bot_b1" },
    { chatId: "group_b", botId: "bot_b2" },
  ])
  await db.insert(schema.memories).values([
    {
      id: "mem_a",
      userId: A,
      kind: "preference",
      content: "A prefers short answers",
      embedding: embedding(),
      importance: 5,
      source: "explicit",
    },
    {
      id: "mem_b",
      userId: B,
      kind: "preference",
      content: "B likes tables",
      embedding: embedding(),
      importance: 5,
      source: "explicit",
    },
  ])
  await db.insert(schema.connectorAuthAttempts).values({
    state: "6f1c1c55-2f63-4b8b-9b0e-0a3c2f4f1e11",
    userId: A,
    accountId: "ca_a",
    toolkit: "gmail",
    returnUrl: "krafty://apps/connected",
    expiresAt: new Date(Date.now() + 60_000),
  })
})

after(async () => {
  await database?.stop()
})

const rejects = (promise: Promise<unknown>, message: RegExp) =>
  assert.rejects(promise, (error: Error) => {
    assert.match(error.message, message)
    return true
  })

test("B cannot read, grant or change A's fantasy lineup permission", async () => {
  await rejects(fantasy.getFantasySettings(B, "bot_a1"), /Bot not found/)
  await rejects(
    fantasy.initializeFantasySettings(B, "bot_a1", "autonomous"),
    /Bot not found/
  )
  await rejects(
    fantasy.saveFantasySettings(B, "bot_a1", {
      mode: "autonomous",
      enabled: false,
      teamUrl: "",
      timezone: "UTC",
      checkTime: "09:00",
    }),
    /Bot not found/
  )
})

test("B can't see A's chats, bots or memories", async () => {
  assert.equal(await chats.findChat(B, "chat_a1"), null)
  assert.equal(await chats.findChat(B, "group_a"), null)
  assert.deepEqual((await chats.listChats(B)).map((chat) => chat.id).sort(), [
    "chat_b1",
    "group_b",
  ])
  assert.equal(await bots.findBot(B, "bot_a1"), null)
  assert.deepEqual(
    (await bots.listBots(B)).map((bot) => bot.id),
    ["bot_b1", "bot_b2"]
  )
  const overview = await memory.getMemoryOverview(B)
  assert.deepEqual(
    overview.memories.map((row) => row.id),
    ["mem_b"]
  )
  assert.deepEqual(
    overview.teammates.map((bot) => bot.id),
    ["bot_b1", "bot_b2"]
  )
})

test("B can't open, stream or check A's chat sessions", async () => {
  await rejects(
    chats.startChatSession(caller(B), { chatId: "chat_a1", clientData: {} }),
    /Chat not found/
  )
  await rejects(
    chats.mintChatAccessToken(caller(B), "chat_a1"),
    /Chat not found/
  )
  await rejects(chats.getChatTurnStatus(B, "chat_a1"), /Chat not found/)
  await rejects(chats.loadTranscript(B, "group_a"), /Chat not found/)
})

test("a gift routine brief belongs to one owner, bot and direct chat", async () => {
  const { giftRoutineBrief } = await import("../services/gifts")
  const { teamOperationId } = await import("../lib/team-policy")
  const id = teamOperationId(A, "gift-routine", "a1")
  await db.insert(schema.routines).values({
    id,
    userId: A,
    botId: "bot_a1",
    chatId: "chat_a1",
    title: "Private reading",
    prompt: "Read",
    schedule: { kind: "daily", days: [6], time: "09:00" },
    timezone: "UTC",
  })
  const read = () => giftRoutineBrief(A, "bot_a1", "chat_a1")
  assert.equal((await read())?.title, "Private reading")
  assert.equal(await giftRoutineBrief(B, "bot_a1", "chat_a1"), undefined)
  assert.equal(await giftRoutineBrief(A, "bot_a2", "chat_a1"), undefined)
  assert.equal(await giftRoutineBrief(A, "bot_a1", "group_a"), undefined)
  // The derived ID alone must never authorize a moved routine.
  await db
    .update(schema.routines)
    .set({ chatId: "group_a" })
    .where(eq(schema.routines.id, id))
  assert.equal(await read(), undefined)
  await db.delete(schema.routines).where(eq(schema.routines.id, id))
})

test("B can't start, pause or reset A's computer", async () => {
  await rejects(chats.getDesktopUrl(caller(B), "chat_a1"), /Chat not found/)
  await rejects(chats.pauseDesktop(B, "chat_a1"), /Chat not found/)
  await rejects(chats.resetDesktop(caller(B), "chat_a1"), /Chat not found/)
  // The account computer is shown in group chats too, still owner-scoped
  await rejects(chats.getDesktopUrl(caller(B), "group_a"), /Chat not found/)
  await rejects(chats.pauseDesktop(B, "group_a"), /Chat not found/)
  await rejects(chats.resetDesktop(caller(B), "group_a"), /Chat not found/)
  await rejects(chats.getComputerInUse(B, "chat_a1"), /Chat not found/)
  await rejects(chats.getComputerInUse(B, "group_a"), /Chat not found/)
  await rejects(chats.getComputerStatus(B, "chat_a1"), /Chat not found/)
  await rejects(
    chats.setComputerControl(B, "chat_a1", "take"),
    /Chat not found/
  )
  // A's own status does not create a computer
  const status = await chats.getComputerStatus(A, "chat_a1")
  assert.equal(status.state, "none")
  assert.equal(status.missing, false)
})

test("AI report endpoint rejects cookies without a bearer token", async () => {
  const { POST } =
    await import("../app/api/v1/chats/[chatId]/messages/[messageId]/report/route")
  const response = await POST(
    new NextRequest(
      "https://kraftybot.app/api/v1/chats/chat_a1/messages/reply/report",
      {
        method: "POST",
        headers: {
          cookie: "__session=untrusted",
          "content-type": "application/json",
        },
        body: JSON.stringify({ reason: "unsafe" }),
      }
    ),
    { params: Promise.resolve({ chatId: "chat_a1", messageId: "reply" }) }
  )
  assert.equal(response.status, 401)
  assert.equal((await response.json()).error.code, "unauthorized")
  assert.equal(response.headers.get("cache-control"), "private, no-store")
})

test("B can't report A's assistant message or reach its provider transcript", async () => {
  await rejects(
    reports.reportAIContent(
      B,
      "chat_a1",
      "reply_a",
      { reason: "unsafe" },
      {
        loadTranscript: async () => {
          throw new Error("Provider must not be reached")
        },
      }
    ),
    /Chat not found/
  )
  assert.equal((await db.select().from(schema.aiContentReports)).length, 0)
})

test("AI reports validate input, verify assistant messages, deduplicate and cascade", async () => {
  await db.insert(schema.chats).values({ id: "chat_report", userId: A })
  let loads = 0
  const dependencies = {
    loadTranscript: async (userId: string, chatId: string) => {
      assert.equal(userId, A)
      assert.equal(chatId, "chat_report")
      loads++
      return {
        messages: [
          {
            id: "reply",
            role: "assistant",
            parts: [
              { type: "text", text: "Reported response" },
              { type: "tool-bash", input: { secret: "not captured" } },
            ],
          },
          {
            id: "question",
            role: "user",
            parts: [{ type: "text", text: "User text" }],
          },
        ],
      }
    },
  }
  for (const messageId of ["question", "missing"])
    await rejects(
      reports.reportAIContent(
        A,
        "chat_report",
        messageId,
        { reason: "unsafe" },
        dependencies
      ),
      /Message not found/
    )
  await rejects(
    reports.reportAIContent(
      A,
      "chat_report",
      "reply",
      { reason: "unsafe" },
      {
        loadTranscript: async () => {
          throw new Error("Provider unavailable")
        },
      }
    ),
    /Provider unavailable/
  )
  assert.equal((await db.select().from(schema.aiContentReports)).length, 0)
  for (const input of [
    { reason: "unknown" },
    { reason: "unsafe", details: "x".repeat(1001) },
    { reason: "unsafe", userId: B },
  ])
    assert.equal(schema.aiContentReportSchema.safeParse(input).success, false)
  assert.equal(
    schema.aiContentReportSchema.safeParse({
      reason: "other",
      details: "x".repeat(1000),
    }).success,
    true
  )
  const results = await Promise.all([
    reports.reportAIContent(
      A,
      "chat_report",
      "reply",
      { reason: "unsafe", details: " Please review " },
      dependencies
    ),
    reports.reportAIContent(
      A,
      "chat_report",
      "reply",
      { reason: "unsafe", details: " Please review " },
      dependencies
    ),
  ])
  assert.deepEqual(results.map((result) => result.created).sort(), [
    false,
    true,
  ])
  const [saved] = await db
    .select()
    .from(schema.aiContentReports)
    .where(eq(schema.aiContentReports.chatId, "chat_report"))
  assert.equal(saved.userId, A)
  assert.equal(saved.messageText, "Reported response")
  assert.equal(saved.details, "Please review")
  assert.equal(saved.reason, "unsafe")
  const previousLoads = loads
  assert.deepEqual(
    await reports.reportAIContent(
      A,
      "chat_report",
      "reply",
      { reason: "other" },
      {
        loadTranscript: async () => {
          throw new Error("Provider unavailable")
        },
      }
    ),
    { reported: true, created: false }
  )
  assert.equal(loads, previousLoads)
  await db
    .delete(schema.chats)
    .where(and(eq(schema.chats.id, "chat_report"), eq(schema.chats.userId, A)))
  assert.equal((await db.select().from(schema.aiContentReports)).length, 0)
})

test("AI reports store whitespace-only optional details as null", async () => {
  const chatId = "chat_report_blank"
  await db.insert(schema.chats).values({ id: chatId, userId: A })
  await reports.reportAIContent(
    A,
    chatId,
    "reply",
    { reason: "other", details: " \t\n " },
    {
      loadTranscript: async () => ({
        messages: [
          {
            id: "reply",
            role: "assistant",
            parts: [{ type: "text", text: "Response" }],
          },
        ],
      }),
    }
  )
  const [saved] = await db
    .select()
    .from(schema.aiContentReports)
    .where(eq(schema.aiContentReports.chatId, chatId))
  assert.equal(saved.details, null)
  await db
    .delete(schema.chats)
    .where(and(eq(schema.chats.id, chatId), eq(schema.chats.userId, A)))
})

test("B can't rename, re-staff or delete A's group chat", async () => {
  await rejects(
    chats.updateGroupChat(B, "group_a", {
      name: "Mine now",
      botIds: ["bot_b1", "bot_b2"],
    }),
    /Chat not found/
  )
  // Nor pull A's bots into B's own group
  await rejects(
    chats.updateGroupChat(B, "group_b", {
      name: "B team",
      botIds: ["bot_b1", "bot_a1"],
    }),
    /Bot not found/
  )
  await rejects(chats.deleteGroupChat(B, "group_a"), /Chat not found/)
  await rejects(
    chats.reorderSidebarConversations(B, ["chat_b1", "chat_a1"]),
    /Conversations changed/
  )

  const group = await chats.findChat(A, "group_a")
  assert.equal(group?.name, "A team")
  assert.deepEqual(
    group?.bots.map((bot) => bot.id),
    ["bot_a1", "bot_a2"]
  )
  assert.equal(
    (await chats.findChat(B, "group_b"))?.bots.some((bot) => bot.userId === A),
    false
  )
})

async function paidTeam(userId: string, size: number) {
  const now = new Date()
  await db.insert(schema.accountPlans).values({
    userId,
    tier: "paid",
    periodStart: new Date(now.getTime() - 86_400_000),
    periodEnd: new Date(now.getTime() + 30 * 86_400_000),
    checkedAt: now,
  })
  const botIds = Array.from({ length: size }, (_, i) => `${userId}_bot_${i}`)
  await db
    .insert(schema.bots)
    .values(botIds.map((id) => ({ id, userId, name: id, job: "Writer" })))
  return botIds
}

function groupMembers(chatId: string) {
  return db
    .select()
    .from(schema.chatMembers)
    .where(eq(schema.chatMembers.chatId, chatId))
    .orderBy(schema.chatMembers.botId)
}

test("group pins are owner-only, retry-safe and independent of conversation order", async () => {
  const owner = "group_pins"
  const botIds = await paidTeam(owner, 2)
  const first = await chats.createGroupChat(
    owner,
    { name: "First", botIds },
    "first"
  )
  const second = await chats.createGroupChat(
    owner,
    { name: "Second", botIds },
    "second"
  )
  await rejects(chats.setGroupPinned(B, first.id, true), /Chat not found/)
  await rejects(chats.setGroupPinned(A, "chat_a1", true), /Chat not found/)
  await chats.reorderSidebarConversations(owner, [first.id, second.id])
  await chats.setGroupPinned(owner, first.id, true)
  await chats.setGroupPinned(owner, second.id, true)
  await chats.setGroupPinned(owner, first.id, true)
  const prefs = () => chats.getSidebarPreferences(owner)
  assert.deepEqual((await prefs()).pinnedGroupIds, [first.id, second.id])
  await rejects(
    chats.reorderPinnedGroups(owner, [first.id, "group_a"]),
    /Conversations changed/
  )
  await rejects(
    chats.reorderPinnedGroups(B, [second.id, first.id]),
    /Conversations changed/
  )
  await rejects(
    chats.reorderPinnedGroups(owner, [first.id, first.id]),
    /Duplicate IDs/
  )
  await chats.reorderPinnedGroups(owner, [second.id, first.id])
  assert.deepEqual(await prefs(), {
    conversationOrder: [first.id, second.id],
    pinnedGroupIds: [second.id, first.id],
  })
  await chats.setGroupPinned(owner, first.id, false)
  await rejects(
    chats.reorderPinnedGroups(owner, [first.id, second.id]),
    /Conversations changed/
  )
  assert.deepEqual((await prefs()).pinnedGroupIds, [second.id])
  await chats.deleteGroupChat(owner, second.id, async () => {})
  assert.deepEqual((await prefs()).pinnedGroupIds, [])
  assert.equal((await chats.findChat(owner, first.id))?.bots.length, 2)
})

test("a group create retry keeps the first name and eight members", async () => {
  const owner = "group_retry"
  const ids = await paidTeam(owner, 9)
  const original = { name: "First", botIds: ids.slice(0, 8) }
  const changed = { name: "Second", botIds: ids.slice(1) }
  const first = await chats.createGroupChat(owner, original, "request")
  const group = await chats.findChat(owner, first.id)
  assert.ok(group)
  assert.equal(group.name, original.name)
  assert.deepEqual(
    group.bots.map((bot) => bot.id),
    original.botIds
  )
  const members = await groupMembers(first.id)
  assert.equal(members.length, 8)

  for (const input of [original, changed]) {
    const replay = await chats.createGroupChat(owner, input, "request")
    assert.equal(replay.id, first.id)
    assert.equal(replay.name, original.name)
    const current = await chats.findChat(owner, replay.id)
    assert.ok(current)
    assert.equal(current.name, original.name)
    assert.deepEqual(
      current.bots.map((bot) => bot.id),
      original.botIds
    )
    assert.deepEqual(await groupMembers(first.id), members)
  }
})

test("replaying a group create after an edit preserves membership and join times", async () => {
  const owner = "group_edit"
  const original = { name: "Original", botIds: await paidTeam(owner, 3) }
  const edited = { name: "Edited", botIds: original.botIds.slice(1) }
  const first = await chats.createGroupChat(owner, original, "request")
  const retained = (await groupMembers(first.id)).slice(1)
  await chats.updateGroupChat(owner, first.id, edited)

  const replay = await chats.createGroupChat(owner, original, "request")
  assert.equal(replay.id, first.id)
  assert.equal(replay.name, edited.name)
  assert.deepEqual(await groupMembers(first.id), retained)
})

test("group create retries validate ownership and scope the request ID to the owner", async () => {
  const owner = "group_owner"
  const other = "group_other"
  const original = { name: "Original", botIds: await paidTeam(owner, 2) }
  const separate = { name: "Other", botIds: await paidTeam(other, 2) }
  const first = await chats.createGroupChat(owner, original, "request")
  await rejects(
    chats.createGroupChat(owner, separate, "request"),
    /Bot not found/
  )
  const second = await chats.createGroupChat(other, separate, "request")
  const third = await chats.createGroupChat(owner, original, "another")
  assert.notEqual(second.id, first.id)
  assert.notEqual(third.id, first.id)
  assert.equal(await chats.findChat(other, first.id), null)
  assert.equal(await chats.findChat(owner, second.id), null)
  assert.deepEqual(
    (await groupMembers(first.id)).map((member) => member.botId),
    original.botIds
  )
})

test("concurrent group creates with one request ID keep one complete roster", async () => {
  const owner = "group_race"
  const ids = await paidTeam(owner, 9)
  const inputs = [
    { name: "First", botIds: ids.slice(0, 8) },
    { name: "Second", botIds: ids.slice(1) },
  ]
  const [first, second] = await Promise.all(
    inputs.map((input) => chats.createGroupChat(owner, input, "request"))
  )
  assert.equal(first.id, second.id)
  assert.equal(first.name, second.name)
  const winner = inputs.find((input) => input.name === first.name)
  assert.ok(winner)
  const members = await groupMembers(first.id)
  assert.equal(members.length, 8)
  assert.deepEqual(
    members.map((member) => member.botId),
    winner.botIds
  )
})

test("B can't edit, pin, reorder or delete A's bots", async () => {
  await rejects(
    bots.updateBot(B, "bot_a1", {
      name: "Mine",
      job: "Spy",
      avatar: "x",
      instructions: null,
    }),
    /Bot not found/
  )
  await rejects(bots.setBotPinned(B, "bot_a1", true), /Bot not found/)
  await rejects(bots.reorderPinnedBots(B, ["bot_a1"]), /Pinned bots changed/)
  await rejects(bots.deleteBot(B, "bot_a1"), /Bot not found/)

  const bot = await bots.findBot(A, "bot_a1")
  assert.equal(bot?.name, "Quill")
  assert.equal(bot?.pinnedAt, null)
  assert.ok(await chats.findChat(A, "chat_a1"))
})

test("B can't edit or delete A's memories, or scope a memory to A's bot", async () => {
  await rejects(
    memory.updateMemory(B, "mem_a", {
      content: "Rewritten",
      kind: "preference",
      botId: null,
      pinned: true,
    }),
    /Memory not found/
  )
  await rejects(
    memory.updateMemory(B, "mem_b", {
      content: "B likes tables",
      kind: "preference",
      botId: "bot_a1",
      pinned: false,
    }),
    /Teammate not found/
  )
  await rejects(memory.deleteMemory(B, "mem_a"), /Memory not found/)
  assert.deepEqual(
    (await memory.getMemoryOverview(A)).memories.map((row) => [
      row.id,
      row.pinned,
    ]),
    [["mem_a", false]]
  )
})

test("B can't see or dismiss A's notices, and dismissing twice is harmless", async () => {
  const notices = await import("../services/notices")
  const [owner, other] = ["user_notice_a", "user_notice_b"]
  await db.insert(schema.notices).values([
    { id: "notice_a", userId: owner, title: "Drew gave you Krafty Pro" },
    { id: "notice_b", userId: other, title: "Welcome" },
  ])
  assert.deepEqual(
    (await notices.listNotices(other)).map((notice) => notice.id),
    ["notice_b"]
  )
  await rejects(notices.dismissNotice(other, "notice_a"), /Notice not found/)
  assert.equal((await notices.listNotices(owner)).length, 1)

  await notices.dismissNotice(owner, "notice_a")
  const [first] = await db
    .select({ dismissedAt: schema.notices.dismissedAt })
    .from(schema.notices)
    .where(eq(schema.notices.id, "notice_a"))
  await notices.dismissNotice(owner, "notice_a")
  const [second] = await db
    .select({ dismissedAt: schema.notices.dismissedAt })
    .from(schema.notices)
    .where(eq(schema.notices.id, "notice_a"))
  assert.ok(first.dismissedAt)
  assert.deepEqual(second.dismissedAt, first.dismissedAt)
  assert.deepEqual(await notices.listNotices(owner), [])
  await rejects(notices.dismissNotice(owner, "missing"), /Notice not found/)
})

test("B can't complete or consume A's app connection attempt", async () => {
  const state = "6f1c1c55-2f63-4b8b-9b0e-0a3c2f4f1e11"
  assert.deepEqual(
    await connectors.finishMobileAppConnection(B, {
      state,
      status: "success",
      accountId: "ca_a",
    }),
    { connected: false }
  )
  // A's attempt is still there for A to finish
  assert.equal(
    await connectors.mobileConnectionReturnUrl(state),
    "krafty://apps/connected"
  )
})

test("B can't finish a connection with A's account ID, even one the provider reports active", async () => {
  const state = "6f1c1c55-2f63-4b8b-9b0e-0a3c2f4f1e22"
  await db.insert(schema.connectorAuthAttempts).values({
    state,
    userId: B,
    accountId: "ca_b",
    toolkit: "gmail",
    returnUrl: "krafty://apps/connected",
    expiresAt: new Date(Date.now() + 60_000),
  })
  const asked: string[] = []
  assert.deepEqual(
    await connectors.finishMobileAppConnection(
      B,
      { state, status: "success", accountId: "ca_a" },
      {
        loadAccounts: async (owner) => {
          asked.push(owner)
          return {
            items: [
              {
                id: "ca_a",
                status: "ACTIVE",
                isDisabled: false,
                toolkit: { slug: "gmail" },
              },
            ],
          }
        },
      }
    ),
    { connected: false }
  )
  // The attempt's own account ID decides, and the lookup was B's alone
  assert.equal(asked.length, 0)
})

test("B can't start a connection from A's chat or with a bot outside the chat", async () => {
  const origin = "https://example.test"
  const input = { slug: "gmail", returnUrl: "krafty://apps/connected" }
  // Rejected before the provider is reached
  await rejects(
    connectors.beginMobileAppConnection(
      B,
      { ...input, chatId: "chat_a1", botId: "bot_a1", questionId: "q" },
      origin
    ),
    /Chat not found/
  )
  await rejects(
    connectors.beginMobileAppConnection(
      B,
      { ...input, chatId: "group_a" },
      origin
    ),
    /Chat not found/
  )
  // B's own chat, but a bot that isn't a member (A's bot, and B's other bot)
  for (const botId of ["bot_a1", "bot_b2"])
    await rejects(
      connectors.beginMobileAppConnection(
        B,
        { ...input, chatId: "chat_b1", botId },
        origin
      ),
      /Chat not found/
    )
  await rejects(
    connectors.beginAppConnection(B, "gmail", origin, {
      chatId: "chat_a1",
      questionId: "q",
      botId: "bot_a1",
    }),
    /Chat not found/
  )
  // questionId or botId without chatId is a validation error
  await rejects(
    connectors.beginMobileAppConnection(
      B,
      { ...input, questionId: "q" },
      origin
    ),
    /chatId/
  )
})

test("B can't list, overwrite, read or delete A's API keys, or wake A's chat with one", async () => {
  const service = await import("../services/secrets")
  const { wakeAfterSecret } = await import("../lib/secret-wake")
  const { loadUserSecretEnv } = await import("../lib/user-secrets")
  // A throwaway key for the ciphertext, set only for this test
  const previous = process.env.CHATGPT_TOKEN_ENCRYPTION_KEY
  process.env.CHATGPT_TOKEN_ENCRYPTION_KEY = "ab".repeat(32)
  try {
    await service.saveSecret(A, {
      name: "OPENAI_API_KEY",
      label: "A's OpenAI",
      value: "sk-test-a-value",
    })
    assert.deepEqual(await service.listSecrets(B), [])
    await rejects(service.deleteSecret(B, "OPENAI_API_KEY"), /^Key not found$/)
    // B saving the same name makes B's own key; A's is untouched
    await service.saveSecret(B, {
      name: "OPENAI_API_KEY",
      label: "B's OpenAI",
      value: "sk-test-b-value",
    })
    assert.deepEqual(await loadUserSecretEnv(A), {
      OPENAI_API_KEY: "sk-test-a-value",
    })
    assert.deepEqual(await loadUserSecretEnv(B), {
      OPENAI_API_KEY: "sk-test-b-value",
    })
    assert.deepEqual(
      (await service.listSecrets(A)).map((secret) => secret.label),
      ["A's OpenAI"]
    )

    // The wake checks the chat and the bot before posting anything
    const posted: string[] = []
    const postChatMessage = async (chatId: string) => {
      posted.push(chatId)
      return { inputSeq: 1 }
    }
    const attempt = {
      questionId: "call_1",
      name: "OPENAI_API_KEY",
      label: "B's OpenAI",
    }
    for (const target of [
      { chatId: "chat_a1" },
      { chatId: "chat_a1", botId: "bot_a1" },
      { chatId: "group_a", botId: "bot_a2" },
      // B's own chat, with a bot that isn't a member
      { chatId: "chat_b1", botId: "bot_a1" },
      { chatId: "chat_b1", botId: "bot_b2" },
    ])
      assert.deepEqual(
        await wakeAfterSecret(
          B,
          { ...attempt, ...target },
          { postChatMessage }
        ),
        { woke: false },
        JSON.stringify(target)
      )
    assert.deepEqual(posted, [])
    // Through the service: B's key is saved, A's chat is not woken
    const saved = await service.saveSecret(
      B,
      {
        name: "GH_TOKEN",
        label: "GitHub",
        value: "ghp_test_b_value",
        chatId: "chat_a1",
        botId: "bot_a1",
        questionId: "call_2",
      },
      {
        wake: (userId, values) =>
          wakeAfterSecret(userId, values, { postChatMessage }),
      }
    )
    assert.equal(saved.woke, false)
    assert.deepEqual(posted, [])
    assert.deepEqual(
      await wakeAfterSecret(
        B,
        { ...attempt, chatId: "chat_b1", botId: "bot_b1" },
        { postChatMessage }
      ),
      { woke: true, inputSeq: 1 }
    )
    assert.deepEqual(posted, ["chat_b1"])
    await service.deleteSecret(B, "GH_TOKEN")
  } finally {
    process.env.CHATGPT_TOKEN_ENCRYPTION_KEY = previous
    if (previous === undefined) delete process.env.CHATGPT_TOKEN_ENCRYPTION_KEY
  }
})

// Every handler's identity comes from apiRoute (the Clerk session), so no
// route can act for a userId taken from the request
test("B can't list or remove A's Always allow rules", async () => {
  const service = await import("../services/approvals")
  await db.insert(schema.approvalRules).values({
    userId: A,
    botId: "bot_a1",
    toolSlug: "NOTION_UPDATE_PAGE",
    accountId: "ca_a",
  })
  assert.deepEqual(await service.listApprovalRules(B), [])
  await assert.rejects(
    service.revokeApprovalRule(B, {
      botId: "bot_a1",
      toolSlug: "NOTION_UPDATE_PAGE",
    }),
    /Rule not found/
  )
  assert.equal((await service.listApprovalRules(A)).length, 1)
  await service.revokeApprovalRule(A, {
    botId: "bot_a1",
    toolSlug: "NOTION_UPDATE_PAGE",
  })
  assert.equal((await service.listApprovalRules(A)).length, 0)
})

test("every /api/v1 handler runs through apiRoute", () => {
  const root = join(import.meta.dirname, "../app/api/v1")
  const routes: string[] = []
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name)
      if (statSync(path).isDirectory()) walk(path)
      else if (name === "route.ts") routes.push(path)
    }
  }
  walk(root)
  assert.ok(routes.length > 20)
  // The OAuth bridge has no session by design: it only redirects to the
  // return link stored with the attempt, and completing needs the app's token
  const public_ = new Set([join(root, "apps/connections/callback/route.ts")])
  for (const path of routes) {
    const source = readFileSync(path, "utf8")
    const handlers = [
      ...source.matchAll(
        /export\s+(?:async\s+function|const)\s+(GET|POST|PUT|PATCH|DELETE)\b[^\n]*/g
      ),
    ]
    assert.ok(handlers.length > 0, path)
    for (const [line] of handlers) {
      if (public_.has(path)) continue
      assert.match(line, /= apiRoute(<[^>]+>)?\(/, `${path}: ${line}`)
    }
    assert.doesNotMatch(
      source,
      /userId\s*[:=]\s*(input|body|params|values)\b/,
      path
    )
  }
})

test("deleting B's account removes B's data and nothing of A's", async () => {
  const account = await import("../services/account")
  const calls: string[] = []
  // Kept apart from `calls`, whose order the assertions below check
  const appleCalls: string[] = []
  const steps = () => ({
    cancelSubscriptions: async (userId: string) => {
      calls.push(`billing:${userId}`)
    },
    revokeApple: async (userId: string) => {
      appleCalls.push(userId)
      return "none" as const
    },
    eraseChat: async (chatId: string) => {
      calls.push(`erase:${chatId}`)
    },
    // services/bots.deleteBot without its Sentry log, which needs Next's
    // bundling; its owner check is covered above
    deleteBot: async (userId: string, botId: string) => {
      await db
        .delete(schema.chats)
        .where(
          and(
            eq(schema.chats.userId, userId),
            eq(schema.chats.kind, "direct"),
            inArray(
              schema.chats.id,
              db
                .select({ id: schema.chatMembers.chatId })
                .from(schema.chatMembers)
                .where(eq(schema.chatMembers.botId, botId))
            )
          )
        )
      await db
        .delete(schema.bots)
        .where(and(eq(schema.bots.id, botId), eq(schema.bots.userId, userId)))
    },
    // lib/account-computer.deleteAccountComputer without the provider
    deleteComputer: async (userId: string) => {
      calls.push(`computer:${userId}`)
      await db
        .delete(schema.computers)
        .where(eq(schema.computers.userId, userId))
    },
    disconnectChatGPT: async (userId: string) =>
      calls.push(`chatgpt:${userId}`),
    disconnectApps: async (userId: string) => {
      calls.push(`apps:${userId}`)
    },
    deleteUser: async (userId: string) => calls.push(`clerk:${userId}`),
  })

  await db.insert(schema.forYouScans).values([
    { userId: A, status: "done" },
    { userId: B, status: "done" },
  ])
  await db.insert(schema.notices).values([
    { userId: A, title: "For A" },
    { userId: B, title: "For B" },
  ])
  await db
    .insert(schema.computers)
    .values([{ userId: A }, { userId: B }])
    .onConflictDoNothing()
  await db.insert(schema.appleSignInGrants).values(
    [A, B].map((userId) => ({
      userId,
      clientId: "app.kraftybot.mobile",
      subject: `apple_${userId}`,
      refreshToken: "v1.encrypted",
    }))
  )
  await db.insert(schema.aiContentReports).values([
    {
      userId: A,
      chatId: "chat_a1",
      messageId: "reply_a",
      reason: "unsafe",
      messageText: "A's reported text",
    },
    {
      userId: B,
      chatId: "chat_b1",
      messageId: "reply_b",
      reason: "unsafe",
      messageText: "B's reported text",
    },
  ])

  // A billing outage must not destroy the account or any workspace data.
  await rejects(
    account.deleteAccount(B, {
      ...steps(),
      cancelSubscriptions: async () => {
        throw new Error("billing unavailable")
      },
    }),
    /billing unavailable/
  )
  assert.equal((await bots.listBots(B)).length, 2)
  assert.deepEqual(calls, [])

  // A session failure keeps chat IDs available for the next cleanup attempt.
  await rejects(
    account.deleteAccount(B, {
      ...steps(),
      cancelSubscriptions: async () => {},
      eraseChat: async () => {
        throw new Error("session unavailable")
      },
    }),
    /session unavailable/
  )
  assert.equal((await bots.listBots(B)).length, 2)
  assert.equal((await chats.listChats(B)).length, 2)

  assert.deepEqual(await account.deleteAccount(B, steps()), {
    appleSignIn: "none",
  })
  assert.equal(calls[0], `billing:${B}`)
  assert.deepEqual(calls.slice(1, 3).sort(), ["erase:chat_b1", "erase:group_b"])
  // The computer goes last, once no bot is left to bring it back
  assert.deepEqual(calls.slice(3), [
    `chatgpt:${B}`,
    `apps:${B}`,
    `computer:${B}`,
    `clerk:${B}`,
  ])
  // Each provider attempt revokes first; successful Clerk deletion gets a fresh sweep.
  assert.deepEqual(appleCalls, [B, B, B])
  assert.deepEqual(
    (await db.select().from(schema.appleSignInGrants)).map((row) => row.userId),
    [A]
  )
  assert.deepEqual(await bots.listBots(B), [])
  assert.deepEqual(await chats.listChats(B), [])
  assert.deepEqual(
    (
      await db
        .select({ userId: schema.aiContentReports.userId })
        .from(schema.aiContentReports)
    ).map((row) => row.userId),
    [A]
  )
  assert.deepEqual((await memory.getMemoryOverview(B)).memories, [])
  assert.deepEqual(
    (await db.select().from(schema.forYouScans)).map((row) => row.userId),
    [A]
  )
  assert.deepEqual(
    (
      await db
        .select({ userId: schema.notices.userId })
        .from(schema.notices)
        .where(inArray(schema.notices.userId, [A, B]))
    ).map((row) => row.userId),
    [A]
  )
  assert.deepEqual(
    (await db.select().from(schema.computers)).map((row) => row.userId),
    [A]
  )
  // Saved API keys (inserted by the API key test above)
  assert.deepEqual(
    (
      await db
        .select({ userId: schema.userSecrets.userId })
        .from(schema.userSecrets)
    ).map((row) => row.userId),
    [A]
  )

  assert.deepEqual(
    (await bots.listBots(A)).map((bot) => bot.id),
    ["bot_a1", "bot_a2"]
  )
  assert.deepEqual((await chats.listChats(A)).map((chat) => chat.id).sort(), [
    "chat_a1",
    "group_a",
  ])
  assert.deepEqual(
    (await memory.getMemoryOverview(A)).memories.map((row) => row.id),
    ["mem_a"]
  )
  assert.ok(
    await connectors.mobileConnectionReturnUrl(
      "6f1c1c55-2f63-4b8b-9b0e-0a3c2f4f1e11"
    )
  )
})

test("email cards are owner-scoped and saved edits are the only arguments claimed once", async () => {
  const service = await import("../services/approvals")
  const approvalLib = await import("../lib/approvals")
  const { stageEmailDraft, publicEmailDraft, emailExecutionArguments } =
    await import("../lib/email-draft")
  const { emailTool, emailInput } = await import("./helpers/email-draft")
  const input = stageEmailDraft(emailTool, emailInput)!
  await db.insert(schema.approvals).values({
    id: "email_a",
    userId: A,
    botId: "bot_a1",
    chatId: "chat_a1",
    toolkit: "gmail",
    toolSlug: emailTool.slug,
    accountId: "gmail_a",
    arguments: input,
    summary: "Reply to Ayesha",
    expiresAt: new Date(Date.now() + 60_000),
  })
  const draft = publicEmailDraft(input)!
  await rejects(service.getApproval(B, "email_a"), /Approval not found/)
  for (const action of ["save", "send"] as const)
    await rejects(
      service.actOnEmailDraft(B, "email_a", {
        action,
        revision: 0,
        content: draft,
      }),
      /Approval not found/
    )
  await rejects(
    service.actOnEmailDraft(B, "email_a", { action: "discard" }),
    /Approval not found/
  )
  const saved = await service.actOnEmailDraft(A, "email_a", {
    action: "save",
    revision: 0,
    content: { ...draft, body: "Reviewed by Drew" },
  })
  assert.equal(saved.approval.emailDraft?.body, "Reviewed by Drew")
  await rejects(
    service.actOnEmailDraft(A, "email_a", {
      action: "save",
      revision: 0,
      content: draft,
    }),
    /changed on another device/
  )
  const sent = await service.actOnEmailDraft(
    A,
    "email_a",
    {
      action: "send",
      revision: 1,
      content: { ...draft, body: "Final reviewed reply" },
    },
    {
      dispatch: async (_chatId, message) => {
        assert.match(message.text, /runApprovedAction/)
        assert.match(message.text, /email_a/)
      },
    }
  )
  assert.equal(sent.approval.state, "approved")
  assert.equal(sent.approval.emailDraft?.body, "Final reviewed reply")
  await rejects(
    service.actOnEmailDraft(
      A,
      "email_a",
      { action: "send", revision: 1, content: draft },
      {
        dispatch: async () => {
          assert.fail("Duplicate must never dispatch")
        },
      }
    ),
    /changed on another device/
  )
  await db.insert(schema.approvals).values({
    id: "discard_email",
    userId: A,
    botId: "bot_a1",
    chatId: "chat_a1",
    toolkit: "gmail",
    toolSlug: emailTool.slug,
    accountId: "gmail_a",
    arguments: input,
    summary: "Draft to discard",
    expiresAt: new Date(Date.now() + 60_000),
  })
  const discarded = await service.actOnEmailDraft(
    A,
    "discard_email",
    { action: "discard" },
    {
      dispatch: async (_chatId, message) => {
        assert.match(message.text, /declined/)
      },
    }
  )
  assert.equal(discarded.approval.state, "denied")
  assert.equal(
    await approvalLib.claimApproval(A, "bot_a1", "discard_email"),
    undefined
  )
  assert.equal(
    await approvalLib.claimApproval(B, "bot_a1", "email_a"),
    undefined
  )
  const claimed = await approvalLib.claimApproval(A, "bot_a1", "email_a")
  assert.equal(
    emailExecutionArguments(claimed!.arguments).body,
    "Final reviewed reply"
  )
  assert.equal(
    emailExecutionArguments(claimed!.arguments).thread_id,
    "thread_verified"
  )
  assert.equal(
    await approvalLib.claimApproval(A, "bot_a1", "email_a"),
    undefined
  )
  await rejects(
    service.actOnEmailDraft(A, "email_a", {
      action: "save",
      revision: 1,
      content: draft,
    }),
    /already decided/
  )
})

test("worker preferences respect chat ownership, temporary chats and the current account settings", async () => {
  const { chatPreferences, isMemoryOn } = await import("../lib/memory")
  const owner = "prefs"
  await db.insert(schema.chats).values([
    { id: "normal", userId: owner },
    { id: "temporary", userId: owner, memoryMode: "off" },
  ])
  await rejects(chatPreferences(A, "normal"), /Chat not found/)
  await rejects(chatPreferences(owner, "missing"), /Chat not found/)
  assert.deepEqual(await chatPreferences(owner, "normal"), {
    memoryOn: true,
    timezone: null,
  })
  assert.equal(await isMemoryOn(owner, "temporary"), false)
  await db.insert(schema.userSettings).values({
    userId: owner,
    memoryEnabled: false,
    timezone: "America/Chicago",
  })
  assert.deepEqual(await chatPreferences(owner, "normal"), {
    memoryOn: false,
    timezone: "America/Chicago",
  })
})

test("documents are private to their owner and bot, including retries and deletes", async () => {
  const docs = await import("../services/bot-documents")
  const input = {
    requestId: "notes",
    title: "  Notes  ",
    body: "# Notes\n\n- [ ] Task  \n",
  }
  const first = await docs.createDocument(A, "bot_a1", input)
  assert.equal(first.title, "Notes")
  assert.equal(first.body, input.body)
  assert.equal("userId" in first, false)
  await rejects(docs.listDocuments(B, "bot_a1"), /Bot not found/)
  await rejects(docs.createDocument(B, "bot_a1", input), /Bot not found/)
  const edit = { revision: 1, title: "Decisions", body: "Approved" }
  for (const [userId, botId] of [
    [B, "bot_a1"],
    [B, "bot_b1"],
    [A, "bot_a2"],
  ]) {
    await rejects(
      docs.getDocument(userId, botId, first.id),
      /Document not found/
    )
    await rejects(
      docs.updateDocument(userId, botId, first.id, edit),
      /Document not found/
    )
    await rejects(
      docs.deleteDocument(userId, botId, first.id, 1),
      /Document not found/
    )
  }
  const updated = await docs.updateDocument(A, "bot_a1", first.id, edit)
  assert.equal(updated?.revision, 2)
  assert.deepEqual(await docs.createDocument(A, "bot_a1", input), updated)
  assert.deepEqual(
    await docs.updateDocument(A, "bot_a1", first.id, edit),
    updated
  )
  assert.equal(
    await docs.updateDocument(A, "bot_a1", first.id, {
      ...edit,
      body: "stale",
    }),
    null
  )
  assert.equal(await docs.deleteDocument(A, "bot_a1", first.id, 1), false)
  assert.deepEqual(await docs.getDocument(A, "bot_a1", first.id), updated)
  const list = await docs.listDocuments(A, "bot_a1")
  assert.equal(list.length, 1)
  assert.equal("body" in list[0], false)
  assert.deepEqual(await docs.listDocuments(A, "bot_a2"), [])
  assert.equal(await docs.deleteDocument(A, "bot_a1", first.id, 2), true)
  await rejects(docs.getDocument(A, "bot_a1", first.id), /Document not found/)
})

test("bot deletion cascades to its documents and invalid writes don't persist", async () => {
  const docs = await import("../services/bot-documents")
  const botId = "bot_docs"
  await db
    .insert(schema.bots)
    .values({ id: botId, userId: A, name: "Test", job: "Writer" })
  const input = { requestId: "notes", title: "", body: "## Meeting notes" }
  for (const body of ["a".repeat(20001), "a\0b", "\ud800"]) {
    await assert.rejects(docs.createDocument(A, botId, { ...input, body }))
  }
  const doc = await docs.createDocument(A, botId, input)
  assert.equal(doc.title, "Meeting notes")
  await db.delete(schema.bots).where(eq(schema.bots.id, botId))
  await rejects(docs.getDocument(A, botId, doc.id), /Document not found/)
})

test("web batch review is owner scoped and exposes only the saved draft", async () => {
  const service = await import("../services/approvals")
  const { stageEmailDraft } = await import("../lib/email-draft")
  const { emailTool, emailInput } = await import("./helpers/email-draft")
  const batchId = "web-review"
  await db.insert(schema.approvals).values({
    id: "review_mail",
    batchId,
    userId: A,
    botId: "bot_a1",
    chatId: "chat_a1",
    toolkit: "gmail",
    toolSlug: emailTool.slug,
    accountId: "gmail_a",
    arguments: stageEmailDraft(emailTool, emailInput)!,
    summary: "Mail",
    expiresAt: new Date(Date.now() + 60000),
  })
  assert.deepEqual(await service.reviewApprovalBatch(B, batchId), [])
  const [row] = await service.reviewApprovalBatch(A, batchId)
  assert.equal(row.emailDraft?.body, emailInput.body)
  assert.ok(!("arguments" in row))
  const item = { id: row.id, revision: 0 }
  const result = await service.decideApprovalBatch(
    B,
    batchId,
    { decision: "approve" },
    async () => assert.fail(),
    { mode: "reviewed", items: [item] }
  )
  assert.equal(result.decided, 0)
  await assert.rejects(
    service.decideApprovalBatch(
      A,
      batchId,
      { decision: "approve" },
      async () => assert.fail(),
      { mode: "reviewed", items: [item, item] }
    )
  )
})

test("web group retry reuses the committed row and preserves intervening edits", async () => {
  const { groupCreateRequest } = await import("../lib/group-create-request")
  const { requestIdSchema } = await import("../services/bots")
  for (const bad of ["", "bad id", "a".repeat(129), undefined])
    assert.equal(requestIdSchema.safeParse(bad).success, false)
  const owner = "web_group_retry"
  const values = { name: "Original", botIds: await paidTeam(owner, 3) }
  const request = groupCreateRequest()
  const save = (data: typeof values, id: string) =>
    chats.createGroupChat(owner, data, requestIdSchema.parse(id))
  const groups = () =>
    db
      .select()
      .from(schema.chats)
      .where(
        and(eq(schema.chats.userId, owner), eq(schema.chats.kind, "group"))
      )
  await assert.rejects(
    request.submit(values, async (data, id) => {
      await save(data, id)
      throw Error("lost")
    }),
    /lost/
  )
  const [created] = await groups()
  await chats.updateGroupChat(owner, created.id, {
    name: "Changed",
    botIds: values.botIds.slice(1),
  })
  const members = await groupMembers(created.id)
  assert.equal(members.length, 2)
  assert.equal((await request.submit(values, save))?.id, created.id)
  assert.equal((await groups()).length, 1)
  assert.deepEqual(await groupMembers(created.id), members)
  assert.notEqual((await request.submit(values, save))?.id, created.id)
  assert.equal((await groups()).length, 2)
})

test("approval status is bounded, owner and batch scoped and returns only public state", async () => {
  const { approvalBatchStatus: status } = await import("../services/approvals")
  const { stageEmailDraft } = await import("../lib/email-draft")
  const { emailTool, emailInput } = await import("./helpers/email-draft")
  const batchId = "status_batch"
  await db
    .insert(schema.bots)
    .values({ id: "status_bot", userId: B, name: "Status", job: "Test" })
  await db.insert(schema.chats).values({ id: "status_chat", userId: B })
  const base = {
    batchId,
    userId: A,
    botId: "bot_a1",
    chatId: "chat_a1",
    toolkit: "gmail",
    toolSlug: emailTool.slug,
    accountId: "gmail_a",
    arguments: stageEmailDraft(emailTool, emailInput)!,
    summary: "Mail",
    expiresAt: new Date(Date.now() + 60000),
  }
  await db.insert(schema.approvals).values([
    { ...base, id: "status_a" },
    {
      ...base,
      id: "status_b",
      userId: B,
      botId: "status_bot",
      chatId: "status_chat",
    },
    { ...base, id: "status_old", expiresAt: new Date(0) },
    { ...base, id: "status_other", arguments: {} },
    { ...base, id: "status_solo", batchId: null },
  ])
  const ids = ["status_a", "status_b", "status_solo", "status_old", "missing"]
  const rows = await status(A, batchId, ids)
  assert.deepEqual(
    rows.sort((a, b) => a.id.localeCompare(b.id)),
    [
      { id: "status_a", batchPending: 2, revision: 0, state: "pending" },
      { id: "status_old", batchPending: 2, revision: 0, state: "expired" },
    ]
  )
  assert.deepEqual(await status(A, null, ids), [
    { id: "status_solo", batchPending: 0, revision: 0, state: "pending" },
  ])
  assert.deepEqual(await status(B, batchId, ["status_a"]), [])
  assert.deepEqual(await status(A, "wrong", ids), [])
  for (const invalid of [
    [],
    ["a", "a"],
    [""],
    Array.from({ length: 11 }, (_, i) => String(i)),
  ])
    await assert.rejects(status(A, batchId, invalid))
})
