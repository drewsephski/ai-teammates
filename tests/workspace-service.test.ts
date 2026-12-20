import assert from "node:assert/strict"
import { after, before, test } from "node:test"
import { runs } from "@trigger.dev/sdk"

import { startTestDatabase } from "./helpers/test-db"

let database: Awaited<ReturnType<typeof startTestDatabase>>
let db: typeof import("../db").db
let schema: typeof import("../db/schema")
let workspace: typeof import("../services/workspace")

const writer = { id: "writer", name: "Quill", job: "Write", avatar: "ink" }
const scout = { id: "scout", name: "Scout", job: "Read", avatar: "book" }

before(async () => {
  database = await startTestDatabase()
  ;({ db } = await import("../db"))
  schema = await import("../db/schema")
  workspace = await import("../services/workspace")
  await db.insert(schema.bots).values([
    { ...scout, userId: "team", setupComplete: false, createdAt: new Date(2) },
    {
      ...writer,
      userId: "team",
      instructions: "private".repeat(1000),
      createdAt: new Date(1),
    },
    { ...writer, id: "other", userId: "elsewhere" },
  ])
  await db.insert(schema.chats).values([
    { id: "old", userId: "team", lastMessageAt: new Date(1) },
    { id: "new", userId: "team", lastMessageAt: new Date(2) },
    { id: "group", userId: "team", kind: "group", lastMessageAt: new Date(3) },
    { id: "foreign", userId: "elsewhere" },
    { id: "empty", userId: "team" },
    { id: "unowned-member", userId: "team" },
  ])
  await db.insert(schema.chatMembers).values([
    { chatId: "old", botId: writer.id },
    { chatId: "new", botId: writer.id },
    { chatId: "group", botId: writer.id },
    { chatId: "group", botId: scout.id },
    { chatId: "foreign", botId: "other" },
    { chatId: "foreign", botId: scout.id },
    { chatId: "unowned-member", botId: "other" },
  ])
})

after(async () => {
  await database?.stop()
})

test("the first render links to the newest owned direct chat in bot creation order", async (t) => {
  const provider = t.mock.method(runs, "list", () => {
    throw new Error("unexpected provider call")
  })
  assert.deepEqual(await workspace.listWorkspaceBots("empty"), [])
  assert.deepEqual(
    await workspace.listWorkspaceBots("team", { activity: false }),
    [
      { ...writer, chatId: "new", activity: "unknown" },
      { ...scout, chatId: null, activity: "setup" },
    ]
  )
  assert.equal(provider.mock.callCount(), 0)
})

test("only owned chats with owned members contribute tags and activity", async (t) => {
  let tags: string[] = []
  t.mock.method(runs, "list", (filter: { tag: string[] }) => {
    tags = filter.tag
    return [
      {
        tags: ["chat:foreign"],
        status: "EXECUTING",
        metadata: { botId: scout.id },
      },
      { tags: ["chat:group"], status: "QUEUED", metadata: { botId: scout.id } },
      { tags: ["chat:old"], status: "EXECUTING" },
      { tags: ["chat:new"], status: "QUEUED" },
    ]
  })
  assert.deepEqual(await workspace.listWorkspaceBots("team"), [
    { ...writer, chatId: "new", activity: "working" },
    { ...scout, chatId: null, activity: "queued" },
  ])
  assert.deepEqual(tags, ["chat:group", "chat:new", "chat:old"])
})

test("a provider failure keeps setup and direct links intact", async (t) => {
  t.mock.method(runs, "list", () => {
    throw new Error("activity unavailable")
  })
  assert.deepEqual(await workspace.listWorkspaceBots("team"), [
    { ...writer, chatId: "new", activity: "unknown" },
    { ...scout, chatId: null, activity: "setup" },
  ])
})

function projection(config: string | { text: string }) {
  const sql = typeof config === "string" ? config : config.text
  return sql.match(/^select (.*?) from /i)?.[1].replaceAll(/"\w+"\./g, "")
}

for (const size of [1, 50]) {
  test(`workspace reads two narrow projections at team size ${size}`, async (t) => {
    const userId = `team-${size}`
    const bots = Array.from({ length: size }, (_, i) => ({
      ...writer,
      id: `${userId}-${i}`,
    }))
    await db
      .insert(schema.bots)
      .values(
        bots.map((bot, i) => ({ ...bot, userId, createdAt: new Date(i) }))
      )
    const members = bots.flatMap(({ id }) => [
      { chatId: `${id}-b`, botId: id },
      { chatId: `${id}-a`, botId: id },
    ])
    await db.insert(schema.chats).values(
      members.map(({ chatId }) => ({
        id: chatId,
        userId,
        lastMessageAt: new Date(1),
      }))
    )
    await db.insert(schema.chatMembers).values(members)
    const queries = t.mock.method(database.pool, "query")
    const result = await workspace.listWorkspaceBots(userId, {
      activity: false,
    })
    assert.deepEqual(
      queries.mock.calls
        .map(({ arguments: [config] }) => projection(config))
        .sort(),
      [
        '"id", "kind", "bot_id"',
        '"id", "name", "job", "avatar", "setup_complete"',
      ]
    )
    assert.deepEqual(
      result,
      bots.map((bot) => ({
        ...bot,
        chatId: `${bot.id}-a`,
        activity: "unknown",
      }))
    )
    let tags: string[] = []
    const provider = t.mock.method(
      runs,
      "list",
      (filter: { tag: string[] }) => {
        tags = filter.tag
        return []
      }
    )
    const active = await workspace.listWorkspaceBots(userId)
    assert.equal(provider.mock.callCount(), 1)
    assert.deepEqual(tags, members.map(({ chatId }) => `chat:${chatId}`).sort())
    assert.deepEqual(
      active,
      result.map((bot) => ({ ...bot, activity: "ready" }))
    )
  })
}
