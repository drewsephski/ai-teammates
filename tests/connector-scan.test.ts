import test from "node:test"
import assert from "node:assert/strict"
import {
  createAppTools,
  type AppTool,
  type ConnectorRuntime,
} from "../lib/connector-tools"
import { SCAN_PAGE_LIMIT } from "../lib/connector-scan"

const mail = "GMAIL_FETCH_EMAILS"
const options = { toolCallId: "scan", messages: [], context: {} }
async function fixture(
  fetch: (input: Record<string, unknown>, index: number) => unknown,
  {
    slug = mail,
    toolkit = "gmail",
    accounts,
    canScan,
    hold = false,
  }: {
    slug?: string
    toolkit?: string
    accounts?: ConnectorRuntime["accounts"]
    canScan?: () => boolean
    hold?: boolean
  } = {}
) {
  const reads: Record<string, unknown>[] = []
  const allowed: string[] = []
  const entry: AppTool = {
    slug,
    toolkit,
    description: "Read matching records",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        ids_only: { type: "boolean" },
        fields: { type: "string" },
        pageToken: { type: "string" },
        page_token: { type: "string" },
        skip: { type: "integer" },
      },
    },
  }
  const tools = createAppTools(
    "owner",
    {
      accounts: accounts ?? (async () => [{ toolkit, id: "one" }]),
      search: async () => ({ tools: [entry], guidance: {} }),
      schema: async () => entry,
      execute: async (owner, action, input, account) => {
        assert.equal(owner, "owner")
        assert.equal(action, slug)
        assert.equal(account.id, "one")
        reads.push(input)
        return {
          resultType: "completed",
          error: null,
          logId: String(reads.length),
          data: fetch(input, reads.length),
        }
      },
    },
    {
      required: async (_, id) => {
        allowed.push(id)
        return hold
      },
      request: async () => assert.fail("Never stage a write from a scan"),
      claim: async () => undefined,
      complete: async () => {},
    },
    { canScan }
  )
  await tools.searchAppTools.execute!({ query: "read" }, options)
  return {
    reads,
    allowed,
    run: async (
      args: Record<string, unknown> = {},
      scan: "count" | "collect" = "count",
      signal?: AbortSignal
    ) =>
      JSON.parse(
        String(
          await tools.executeAppTool.execute!(
            { slug, arguments: args, scan },
            { ...options, abortSignal: signal }
          )
        )
      ),
  }
}

test("a scan follows only returned tokens, deduplicates IDs and keeps raw content out of counts", async () => {
  const f = await fixture((_, n) => ({
    messages: [
      { messageId: "one", subject: "private" },
      { messageId: "page" + n },
    ],
    nextPageToken: n < 64 ? "opaque " + n : "",
    resultSizeEstimate: 999,
  }))
  const result = await f.run({ query: "in:inbox" })
  assert.deepEqual(result.data, { count: 65, pages: 64, complete: true })
  assert.equal(f.allowed.length, 64)
  assert.equal(f.reads.length, 64)
  assert.deepEqual(f.reads[63], {
    query: "in:inbox",
    ids_only: true,
    page_token: "opaque 63",
  })
  assert.doesNotMatch(JSON.stringify(result), /private|opaque/)
  assert.equal((await f.run()).status, "partial")
  assert.equal(f.reads.length, 64)
})

for (const [slug, toolkit, list] of [
  ["OUTLOOK_QUERY_EMAILS", "outlook", "value"],
  ["GOOGLECALENDAR_EVENTS_LIST", "googlecalendar", "items"],
  ["GOOGLEDRIVE_LIST_FILES", "googledrive", "files"],
]) {
  test(
    slug +
      " collects distinct records in order across empty and overlapping pages",
    async () => {
      const cursor = toolkit === "outlook" ? "page_token" : "pageToken"
      const token = toolkit === "outlook" ? "next_page_token" : "nextPageToken"
      const f = await fixture(
        (_, n) => ({
          [list]: n === 1 ? [] : [{ id: "same" }, { id: String(n) }],
          ...(n < 3 && { [token]: "t" + n }),
        }),
        { slug, toolkit }
      )
      const result = await f.run({}, "collect")
      assert.deepEqual(f.reads, [{}, { [cursor]: "t1" }, { [cursor]: "t2" }])
      assert.deepEqual(result.data, {
        complete: true,
        pages: 3,
        count: 3,
        records: [{ id: "same" }, { id: "2" }, { id: "3" }],
      })
    }
  )
}
test("a scan stops on lost ownership without reading a replacement or returning prior data", async () => {
  let id = "one"
  const f = await fixture(
    () => {
      id = "two"
      return { messages: [{ id: "private" }], nextPageToken: "t" }
    },
    { accounts: async () => [{ id, toolkit: "gmail" }] }
  )
  const result = await f.run({}, "collect")
  assert.equal(result.code, "ACCOUNT_NOT_FOUND")
  assert.equal(f.reads.length, 1)
  assert.doesNotMatch(JSON.stringify(result), /private/)
})
test("scan validation and approval checks run before any provider execution", async () => {
  for (const [opts, args] of [
    [{ slug: "GMAIL_SEND_EMAIL" }, {}],
    [{ toolkit: "other" }, {}],
    [{ hold: true }, {}],
    [{}, { page_token: "later" }],
    [{}, { skip: 2 }],
    [{}, { fields: "id" }],
    [{}, { query: 7 }],
    [{}, { mark_as_read: true }],
  ] as const) {
    const f = await fixture(() => null, opts)
    assert.equal((await f.run(args)).status, "failed")
    assert.equal(f.reads.length, 0)
  }
})
test("cycles, malformed results, overflows and hidden pagination cannot claim a total", async () => {
  for (const data of [
    {},
    { messages: [{}] },
    { messages: [], nextPageToken: 123 },
    { messages: [], nextPageToken: "loop" },
    { messages: [], incompleteSearch: true },
    { messages: [], successful: false },
    { messages: [], hasMore: true },
    { messages: [], "@odata.nextLink": "link" },
    { messages: [{ id: "1", text: "a".repeat(105000) }] },
    { messages: [{ id: "1", text: "a".repeat(33000) }] },
  ]) {
    const f = await fixture(() => data)
    const result = await f.run({}, "collect")
    assert.equal(result.status, "partial")
    assert.equal(result.data.complete, false)
    assert.ok(f.reads.length <= 2)
  }
})
test("page and task limits mark remaining results partial and stop new reads", async () => {
  const more = (_: unknown, n: number) => ({
    messages: [{ id: String(n) }],
    nextPageToken: String(n),
  })
  const f = await fixture(more)
  assert.deepEqual((await f.run()).data, {
    pages: SCAN_PAGE_LIMIT,
    count: SCAN_PAGE_LIMIT,
    complete: false,
  })
  let calls = 0
  const budget = await fixture(more, { canScan: () => ++calls === 1 })
  assert.equal((await budget.run()).status, "partial")
  assert.equal(budget.reads.length, 1)
})
test("cancellation and failed reads stop the scan immediately", async () => {
  const stop = new AbortController()
  const f = await fixture(() => {
    stop.abort()
    return { messages: [], nextPageToken: "t" }
  })
  await assert.rejects(f.run({}, "count", stop.signal), { name: "AbortError" })
  assert.equal(f.reads.length, 1)
  const failed = await fixture(() => {
    throw Error("unavailable")
  })
  assert.notEqual((await failed.run()).status, "succeeded")
  assert.equal(failed.reads.length, 1)
})
