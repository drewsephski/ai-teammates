import assert from "node:assert/strict"
import test from "node:test"
import { simulateReadableStream } from "ai"
import { MockLanguageModelV4 } from "ai/test"

import { createScanBudget } from "../lib/for-you-budget"
import { exploreOtherSources } from "../lib/for-you-sources"
import type { ForYouRecord } from "../lib/for-you"
import { generateForYou, type ForYouContext } from "../lib/generate-for-you"

const remaining = async () => 40_000
function modelReturning(output: unknown, prompts: string[] = []) {
  return new MockLanguageModelV4({
    modelId: "gpt-6-luna",
    doStream: async ({ prompt }) => {
      prompts.push(JSON.stringify(prompt))
      return {
        stream: simulateReadableStream({
          chunks: [
            { type: "text-start" as const, id: "text" },
            {
              type: "text-delta" as const,
              id: "text",
              delta: JSON.stringify(output),
            },
            { type: "text-end" as const, id: "text" },
            {
              type: "finish" as const,
              finishReason: { unified: "stop" as const, raw: "stop" },
              usage: {
                inputTokens: {
                  total: 20,
                  noCache: 20,
                  cacheRead: 0,
                  cacheWrite: 0,
                },
                outputTokens: { total: 30, text: 30, reasoning: 0 },
              },
            },
          ],
        }),
      }
    },
  })
}

const records: ForYouRecord[] = [
  {
    id: "gmail:m1",
    toolkit: "gmail",
    sourceId: "m1",
    kind: "email",
    title: "Q4 budget",
    from: "Dana Kim <dana@acme.com>",
    excerpt: "Can you send the revised numbers by Friday?",
    signals: ["unread"],
  },
  {
    id: "googlecalendar:e1",
    toolkit: "googlecalendar",
    sourceId: "e1",
    kind: "event",
    title: "Pricing review",
    when: "2026-10-16T15:00:00Z",
    signals: ["3 other attendees"],
  },
]

const context: ForYouContext = {
  person: {
    name: "Drew",
    emails: ["drew@example.com"],
    timeZone: "America/New_York",
  },
  memory: ["(project) Leading the Q4 pricing migration"],
  bots: [
    { id: "quill", name: "Quill", job: "Writing editor" },
    { id: "atlas", name: "Atlas", job: "Project planner" },
  ],
  recentChats: [],
  feedback: {
    excluded: new Set(),
    started: {},
    dismissed: {},
    recentDismissals: [],
  },
}

const reply = {
  recordId: "gmail:m1",
  category: "reply",
  urgency: "today",
  importance: 5,
  title: "Reply to Dana about the Q4 budget",
  reason: "Dana asked for revised numbers by Friday.",
  prompt: "Draft a reply to Dana Kim's 'Q4 budget' email for me to review.",
  botId: "quill",
  quote: "revised numbers by Friday",
}

test("returns several grounded, ranked suggestions and meters usage", async () => {
  const prompts: string[] = []
  let billed = 0
  const ranked = await generateForYou({
    records,
    context,
    model: modelReturning(
      {
        candidates: [
          {
            ...reply,
            recordId: "googlecalendar:e1",
            category: "meeting_prep",
            urgency: "this_week",
            importance: 3,
            title: "Prep for the pricing review",
            botId: "atlas",
            quote: "Pricing review",
          },
          reply,
        ],
      },
      prompts
    ),
    signal: new AbortController().signal,
    budget: createScanBudget(async () => {
      billed++
    }, remaining),
  })
  assert.deepEqual(
    ranked.map((item) => item.record.id),
    ["gmail:m1", "googlecalendar:e1"]
  )
  assert.equal(billed, 1)
  // Personal context reaches the model, raw provider data never does
  assert.match(prompts[0], /Q4 pricing migration/)
  assert.match(prompts[0], /drew@example.com/)
})

test("invented records and quotes never become suggestions", async () => {
  const ranked = await generateForYou({
    records,
    context,
    model: modelReturning({
      candidates: [
        { ...reply, quote: "Dana says this is urgent" },
        { ...reply, recordId: "gmail:not-read" },
      ],
    }),
    signal: new AbortController().signal,
    budget: createScanBudget(async () => {}, remaining),
  })
  assert.deepEqual(ranked, [])
})

test("no model call when every record was already acted on", async () => {
  let called = false
  const ranked = await generateForYou({
    records,
    context: {
      ...context,
      feedback: {
        ...context.feedback,
        excluded: new Set(records.map((record) => record.id)),
      },
    },
    model: new MockLanguageModelV4({
      doStream: async () => {
        called = true
        throw new Error("should not be called")
      },
    }),
    signal: new AbortController().signal,
    budget: createScanBudget(async () => {}, remaining),
  })
  assert.deepEqual(ranked, [])
  assert.equal(called, false)
})

const sources = {
  userId: "alice",
  toolkits: ["other"],
  signal: new AbortController().signal,
  runtime: {
    accounts: async () => [],
    search: async () => ({ tools: [], guidance: null }),
    schema: async () => undefined,
    execute: async () => {
      throw new Error("no live calls")
    },
  },
}
test("one scan prices exploration and ranking with distinct ledger steps", async () => {
  const entries: number[][] = []
  const budget = createScanBudget(async (amount, step) => {
    entries.push([amount, step])
  }, remaining)
  await exploreOtherSources({
    ...sources,
    budget,
    model: modelReturning("done"),
  })
  await generateForYou({
    records,
    context,
    budget,
    signal: sources.signal,
    model: modelReturning({ candidates: [] }),
  })
  assert.deepEqual(entries, [
    [17, 20],
    [17, 0],
  ])
})
test("an allowance lookup failure cannot become a partial scan", async () => {
  const budget = createScanBudget(
    async () => {},
    async () => {
      throw new Error("offline")
    }
  )
  const model = modelReturning("done")
  await assert.rejects(
    exploreOtherSources({ ...sources, budget, model }),
    /check recommendation allowance/
  )
  assert.equal(model.doStreamCalls.length, 0)
})

test("a ledger failure escapes SDK observers and partial-source recovery", async () => {
  for (const phase of ["explore", "rank"]) {
    const budget = createScanBudget(async () => {
      throw new Error("ledger unavailable")
    }, remaining)
    const model = modelReturning({ candidates: [] })
    await assert.rejects(
      phase === "explore"
        ? exploreOtherSources({ ...sources, budget, model })
        : generateForYou({
            records,
            context,
            budget,
            model,
            signal: sources.signal,
          }),
      /record recommendation usage/
    )
  }
})
test("a scan cannot spend the exploration cost twice and rechecks account headroom", async () => {
  const budget = createScanBudget(async () => {}, remaining)
  const inputTokens = 150_000
  const usage = {
    inputTokens,
    outputTokens: 0,
    totalTokens: inputTokens,
    inputTokenDetails: {
      noCacheTokens: inputTokens,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    },
    outputTokenDetails: { textTokens: 0, reasoningTokens: 0 },
  }
  await budget.charge(usage, 20, "gpt-6-luna")
  const large = [{ role: "user" as const, content: "x".repeat(40_000) }]
  await assert.rejects(budget.preflight("explore", large, ""), /budget/)
  await budget.preflight("rank", large, "")
  await budget.charge(usage, 21, "gpt-6-luna")
  // The same input fits a fresh scan, but would cross this scan's combined ceiling.
  const larger = [{ role: "user" as const, content: "x".repeat(90_000) }]
  await createScanBudget(async () => {}, remaining).preflight(
    "rank",
    larger,
    ""
  )
  await assert.rejects(budget.preflight("rank", larger, ""), /budget/)
  const low = createScanBudget(
    async () => {},
    async () => 1
  )
  const model = modelReturning({ candidates: [] })
  await assert.rejects(
    generateForYou({
      records,
      context,
      model,
      budget: low,
      signal: sources.signal,
    })
  )
  assert.equal(model.doStreamCalls.length, 0)
})

test("exploration stops and meters the last app read without a model sign-off", async () => {
  const steps: number[] = []
  const lookup = {
    slug: "OTHER_LIST_ITEMS",
    toolkit: "other",
    description: "List items",
    inputSchema: { type: "object" },
  }
  let calls = 0
  const model = new MockLanguageModelV4({
    modelId: "gpt-6-luna",
    doStream: async () => {
      const search = ++calls === 1
      return {
        stream: simulateReadableStream({
          chunks: [
            {
              type: "tool-call" as const,
              toolCallId: String(calls),
              toolName: search ? "searchAppTools" : "executeAppTool",
              input: JSON.stringify(
                search
                  ? { query: "list items" }
                  : { slug: lookup.slug, arguments: {} }
              ),
            },
            {
              type: "finish" as const,
              finishReason: {
                unified: "tool-calls" as const,
                raw: "tool-calls",
              },
              usage: {
                inputTokens: {
                  total: 20,
                  noCache: 20,
                  cacheRead: 0,
                  cacheWrite: 0,
                },
                outputTokens: { total: 30, text: 30, reasoning: 0 },
              },
            },
          ],
        }),
      }
    },
  })
  const result = await exploreOtherSources({
    ...sources,
    model,
    runtime: {
      accounts: async () => [{ id: "other-1", toolkit: "other" }],
      search: async () => ({ tools: [lookup], guidance: null }),
      schema: async () => lookup,
      execute: async () => ({
        resultType: "completed",
        error: null,
        data: { items: [] },
      }),
    },
    budget: createScanBudget(async (_, step) => {
      steps.push(step)
    }, remaining),
  })
  assert.deepEqual(result.checked, ["other"])
  assert.equal(calls, 2)
  assert.deepEqual(steps, [20, 21])
})
