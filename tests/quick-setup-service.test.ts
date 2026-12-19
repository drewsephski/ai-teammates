import assert from "node:assert/strict"
import { after, before, mock, test } from "node:test"
import { sessions } from "@trigger.dev/sdk"
import { startTestDatabase } from "./helpers/test-db"
import { setupBot, type SetupAnswers } from "../lib/quick-setup"

let database: Awaited<ReturnType<typeof startTestDatabase>>
const caller = { userId: "setup-user", has: () => true }
const answers: SetupAnswers = {
  job: "inbox",
  custom: "",
  role: "creator",
  frequency: "friday",
  style: "drafts",
  apps: [{ slug: "outlook", name: "Outlook", noAuth: false }],
  sites: [],
}
const input = {
  answers,
  bot: { ...setupBot(answers), name: "Milo" },
  requestId: "first",
  timezone: "America/New_York",
}
before(async () => {
  database = await startTestDatabase()
  const { db } = await import("../db")
  const { accountPlans } = await import("../db/schema")
  await db
    .insert(accountPlans)
    .values({ userId: caller.userId, tier: "free", checkedAt: new Date() })
})
after(async () => {
  await database?.stop()
})

test("setup persists one configured bot and one local Friday routine. Opening chat dispatches the sealed task once", async () => {
  const { completeQuickSetup } = await import("../services/quick-setup")
  const { db } = await import("../db")
  const { startChatSession } = await import("../services/chats")
  const { openChatMessages } = await import("../lib/chat-content-key")
  const profile = new Map<string, SetupAnswers>()
  const steps = {
    async saveProfile(userId: string, values: SetupAnswers) {
      profile.set(userId, values)
    },
    async embedText() {
      return Array.from({ length: 1024 }, () => 0.01)
    },
  }
  let cached = false
  const starts = mock.method(sessions, "start", async () => ({
    publicAccessToken: "test-token",
    isCached: cached,
  }))
  let message:
    | { id: string; role: string; parts: { type: string; text?: string }[] }
    | undefined
  let posts = 0
  mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (url.includes("/in/records"))
      return Response.json({ records: [{ id: message?.id, seqNum: 0 }] })
    assert.match(url, /in\/append$/)
    posts++
    assert.doesNotMatch(String(init.body), /Email assistant/)
    message = JSON.parse(String(init.body)).payload.message
    return Response.json({ seq: 0 })
  })
  process.env.TRIGGER_SECRET_KEY = "test-only"
  try {
    const result = await completeQuickSetup(caller, input, steps)
    assert.equal(result.ok, true)
    if (!result.ok) return
    assert.deepEqual(result.warnings, [])
    assert.deepEqual(await completeQuickSetup(caller, input, steps), result)
    const bots = await db.query.bots.findMany()
    const routines = await db.query.routines.findMany()
    assert.equal(bots.length, 1)
    assert.equal(bots[0].name, "Milo")
    assert.equal(bots[0].setupComplete, true)
    assert.match(bots[0].instructions ?? "", /Outlook/)
    const memories = await db.query.memories.findMany()
    assert.equal(memories.length, 1)
    assert.equal(memories[0].botId, bots[0].id)
    assert.equal(memories[0].pinned, true)
    assert.match(memories[0].content, /marketer or creator.*drafts/)
    assert.equal(routines.length, 1)
    assert.equal(routines[0].chatId, result.chatId)
    assert.equal(routines[0].botId, bots[0].id)
    assert.deepEqual(routines[0].schedule, {
      kind: "daily",
      days: [5],
      time: "16:00",
    })
    assert.equal(routines[0].timezone, input.timezone)
    assert.deepEqual(profile.get(caller.userId), answers)
    assert.equal(starts.mock.callCount(), 0)
    await assert.rejects(
      startChatSession(
        { ...caller, userId: "someone-else" },
        { chatId: result.chatId, clientData: {} }
      ),
      /Chat not found/
    )
    assert.equal(starts.mock.callCount(), 0)
    const open = () =>
      startChatSession(caller, { chatId: result.chatId, clientData: {} })
    await open()
    cached = true
    await open()
    assert.equal(posts, 1)
    assert.ok(message)
    const [opened] = await openChatMessages(result.chatId, [message])
    assert.match(
      opened.parts[0].text ?? "",
      /Run my first task now: Email assistant/
    )
    const { requestApproval, decideApproval, claimApproval } =
      await import("../lib/approvals")
    const userId = caller.userId
    const botId = bots[0].id
    const approval = await requestApproval({
      userId,
      botId,
      chatId: result.chatId,
      toolkit: "outlook",
      toolSlug: "OUTLOOK_SEND_EMAIL",
      accountId: "test-account",
      arguments: { subject: "Test reply" },
      summary: "Send the reviewed reply",
    })
    assert.equal(await claimApproval(userId, botId, approval.id), undefined)
    await decideApproval(
      userId,
      approval.id,
      "approve",
      undefined,
      async () => {}
    )
    const claimed = await claimApproval(userId, botId, approval.id)
    assert.deepEqual(claimed?.arguments, { subject: "Test reply" })
    assert.equal(await claimApproval(userId, botId, approval.id), undefined)
  } finally {
    mock.restoreAll()
    delete process.env.TRIGGER_SECRET_KEY
  }
})
test("profile and memory provider failures leave a usable on-demand bot. Free capacity is enforced", async () => {
  const { completeQuickSetup } = await import("../services/quick-setup")
  const { db } = await import("../db")
  const unavailable = async () => {
    throw new Error("Offline")
  }
  const create = (requestId: string) =>
    completeQuickSetup(
      caller,
      { ...input, requestId, answers: { ...answers, frequency: "ask" } },
      { saveProfile: unavailable, embedText: unavailable }
    )
  const result = await create("second")
  assert.ok(result.ok && result.warnings.length === 2)
  assert.ok((await create("third")).ok)
  assert.deepEqual(await create("fourth"), { ok: false, reason: "bots" })
  assert.equal((await db.query.routines.findMany()).length, 1)
})

test("setup saves connection cards with the reviewed request and waits for a reply, including on retry", async () => {
  const { completeQuickSetup } = await import("../services/quick-setup")
  const { loadTranscript, startChatSession, findChat } =
    await import("../services/chats")
  const { db } = await import("../db")
  const { accountPlans } = await import("../db/schema")
  const owner = { ...caller, userId: "setup-card-owner" }
  await db
    .insert(accountPlans)
    .values({ userId: owner.userId, tier: "free", checkedAt: new Date() })
  const apps = ["firecrawl", "gmail"].map((slug) => ({
    slug,
    name: "Not the catalog name",
    noAuth: true,
  }))
  const request = {
    ...input,
    answers: { ...answers, apps, frequency: "ask" as const },
  }
  const steps = {
    async saveProfile() {},
    async embedText() {
      return Array.from({ length: 1024 }, () => 0.01)
    },
    async connections(userId: string, slugs: string[]) {
      assert.equal(userId, owner.userId)
      assert.deepEqual(slugs, ["firecrawl", "gmail"])
      return [
        {
          toolkit: "firecrawl",
          name: "Firecrawl",
          logo: null,
          state: "connect" as const,
        },
        {
          toolkit: "gmail",
          name: "Gmail",
          logo: null,
          state: "connect" as const,
        },
      ]
    },
  }
  const result = await completeQuickSetup(owner, request, steps)
  assert.ok(result.ok)
  const { chatId } = result
  const chat = await findChat(owner.userId, chatId)
  assert.match(chat?.lastMessagePreview ?? "", /Connect Firecrawl/)
  await assert.rejects(loadTranscript(caller.userId, chatId), /Chat not found/)
  const { messages, waitingForConnection } = await loadTranscript(
    owner.userId,
    chatId
  )
  assert.equal(waitingForConnection, true)
  assert.equal(messages.length, 2)
  assert.match(messages[0].metadata?.displayPrompt ?? "", /first task as Milo/)
  assert.equal(messages[1].metadata?.botId, chat?.bots[0].id)
  const cards = messages[1].parts.filter((part) => part.type === "tool-askUser")
  assert.deepEqual(
    cards.map((card) => card.output?.appConnection?.name),
    ["Gmail", "Firecrawl"]
  )
  assert.notEqual(cards[0].toolCallId, cards[1].toolCallId)
  assert.equal(JSON.stringify(messages).includes("Not the catalog name"), false)
  assert.deepEqual(
    await completeQuickSetup(owner, request, {
      ...steps,
      connections: async () => [],
    }),
    result
  )
  assert.deepEqual(
    (await loadTranscript(owner.userId, chatId)).messages,
    messages
  )
  const starts = mock.method(sessions, "start", async () => ({
    publicAccessToken: "test-token",
  }))
  const posts = mock.method(globalThis, "fetch", async () =>
    assert.fail("unexpected dispatch")
  )
  try {
    await startChatSession(owner, { chatId, clientData: {} })
    assert.equal(starts.mock.callCount(), 1)
    assert.equal(posts.mock.callCount(), 0)
  } finally {
    mock.restoreAll()
  }
})
