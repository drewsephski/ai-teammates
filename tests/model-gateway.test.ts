import assert from "node:assert/strict"
import { test, type TestContext } from "node:test"
import { APICallError, streamText, tool } from "ai"
import { z } from "zod"
import { chatModel, chatModelCost } from "../lib/model"
import { createWebTools } from "../lib/web-tools"

const glm = "glm-5-3-flash"
const luna = "gpt-5-6-luna"
const prompt = [
  {
    role: "user" as const,
    content: [{ type: "text" as const, text: "Hello" }],
  },
]

function gateway(
  t: TestContext,
  respond: (id: string, body: string) => Response
) {
  const calls: string[] = []
  for (const [key, value] of Object.entries({
    NEON_AI_GATEWAY_BASE_URL: "https://gateway.example.test",
    NEON_AI_GATEWAY_TOKEN: "test-token",
    ANTHROPIC_API_KEY: "test-only",
  })) {
    const original = process.env[key]
    process.env[key] = value
    t.after(() => {
      if (original === undefined) delete process.env[key]
      else process.env[key] = original
    })
  }
  t.mock.method(
    globalThis,
    "fetch",
    async (_url: unknown, init: RequestInit) => {
      const { model } = JSON.parse(String(init.body))
      calls.push(model)
      return respond(model, String(init.body))
    }
  )
  return calls
}

function limited(message: string) {
  return Response.json(
    { error_code: "tpm_rate_limited", message },
    {
      status: 429,
      headers: { "retry-after": "58" },
    }
  )
}

function reply() {
  const item = { type: "message", id: "msg_1", role: "assistant", content: [] }
  const events = [
    { type: "response.output_item.added", output_index: 0, item },
    { type: "response.output_text.delta", item_id: item.id, delta: "Hello" },
    { type: "response.output_item.done", output_index: 0, item },
    {
      type: "response.completed",
      response: { usage: { input_tokens: 100, output_tokens: 10 } },
    },
  ]
  return new Response(
    events.map((e) => "data: " + JSON.stringify(e) + "\n\n").join(""),
    { headers: { "content-type": "text/event-stream" } }
  )
}

for (const anthropic of [false, true]) {
  test(`a GLM token-window rejection switches once and bills Luna (Anthropic first: ${anthropic})`, async (t) => {
    const calls = gateway(t, (id) => {
      if (id === "claude-haiku-5-5")
        return Response.json(
          {
            type: "error",
            error: { type: "overloaded_error", message: "busy" },
          },
          { status: 529 }
        )
      if (id === glm)
        return limited("AI Gateway input token limit for model glm-5-3-flash")
      return reply()
    })
    const prices: number[] = []
    const answer = streamText({
      model: chatModel([], { anthropic }),
      prompt: "Hello",
      maxRetries: 0,
      onStepEnd: ({ model, usage }) => {
        prices.push(chatModelCost(usage, model.modelId))
      },
    })
    assert.equal(await answer.text, "Hello")
    assert.deepEqual(
      calls,
      anthropic ? ["claude-haiku-5-5", glm, luna] : [glm, luna]
    )
    assert.deepEqual(prices, [32])
  })
}

test("Luna keeps web filters optional and honors tools that opt into strict mode", async (t) => {
  let request = ""
  const calls = gateway(t, (id, body) => {
    if (id === glm)
      return limited("AI Gateway input token limit for model " + glm)
    request = body
    return reply()
  })
  const answer = streamText({
    model: chatModel(),
    prompt: "Hello",
    tools: {
      searchWeb: createWebTools().searchWeb,
      exact: tool({ strict: true, inputSchema: z.object({ id: z.string() }) }),
    },
    maxRetries: 0,
  })
  assert.equal(await answer.text, "Hello")
  assert.deepEqual(calls, [glm, luna])
  const [search, exact] = JSON.parse(request).tools
  assert.equal(search.name, "searchWeb")
  assert.equal(search.strict, false)
  assert.ok(search.parameters.required.includes("query"))
  assert.ok(!search.parameters.required.includes("startDate"))
  assert.equal(exact.strict, true)
})

test("no other route or SDK retry on shared limits and ambiguous 429s", async (t) => {
  let message = ""
  const calls = gateway(t, () => limited(message))
  for (message of [
    "AI Gateway account input token limit across all models",
    "daily spend limit",
    "credits_required",
    "Too many requests",
  ]) {
    await assert.rejects(
      async () => chatModel().doStream({ prompt }),
      (error: unknown) =>
        APICallError.isInstance(error) &&
        error.statusCode === 429 &&
        !error.isRetryable
    )
  }
  assert.deepEqual(calls, [glm, glm, glm, glm])
})

test("a second model limit cannot restart the retry chain", async (t) => {
  const calls = gateway(t, (id) =>
    limited("AI Gateway output token limit for model " + id)
  )
  await assert.rejects(
    async () => chatModel().doStream({ prompt }),
    (error: unknown) => APICallError.isInstance(error) && !error.isRetryable
  )
  assert.deepEqual(calls, [glm, luna])
})

test("a document stays on the document route even at its limit", async (t) => {
  const calls = gateway(t, () =>
    limited("AI Gateway input token limit for model " + luna)
  )
  const document = [
    {
      role: "user" as const,
      content: [
        {
          type: "file" as const,
          mediaType: "application/pdf",
          data: "JVBERi0xLjc=",
        },
      ],
    },
  ]
  await assert.rejects(
    async () => chatModel(document).doStream({ prompt }),
    /rate limit/
  )
  assert.deepEqual(calls, [luna])
})
