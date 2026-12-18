import assert from "node:assert/strict"
import test from "node:test"
import { chat, memoryTranscriptStorage } from "@trigger.dev/sdk/ai"
import { mockChatAgent } from "@trigger.dev/sdk/ai/test"
import { isStepCount, simulateReadableStream, tool } from "ai"
import { MockLanguageModelV4 } from "ai/test"
import { z } from "zod"
import { createSocialTools, researchToolsForRun } from "../lib/social-tools"

test("only the development pilot defers available readers, keeping gates and discovery separate", async (t) => {
  const tools = {
    ...createSocialTools(),
    requestComputerApproval: tool({ inputSchema: z.object({}) }),
    searchAppTools: tool({ inputSchema: z.object({}) }),
  }
  const normal = researchToolsForRun(tools, "PRODUCTION")
  assert.equal("searchResearchTools" in normal, false)
  assert.equal(normal.readReviews, tools.readReviews)
  assert.deepEqual(researchToolsForRun({}, "DEVELOPMENT"), {})
  const definitions: string[][] = []
  const sizes: number[] = []
  const model = new MockLanguageModelV4({
    doStream: async (options) => {
      const sent = options.tools ?? []
      definitions.push(sent.map((t) => t.name))
      sizes.push(Buffer.byteLength(JSON.stringify(sent)))
      const search = definitions.length === 2
      return {
        stream: simulateReadableStream({
          chunks: [
            ...(search
              ? [
                  {
                    type: "tool-call" as const,
                    toolCallId: "find",
                    toolName: "searchResearchTools",
                    input: JSON.stringify({ query: "TikTok" }),
                  },
                ]
              : [
                  { type: "text-start" as const, id: "t" },
                  { type: "text-delta" as const, id: "t", delta: "Done" },
                  { type: "text-end" as const, id: "t" },
                ]),
            {
              type: "finish" as const,
              finishReason: {
                unified: search ? ("tool-calls" as const) : ("stop" as const),
                raw: "stop",
              },
              usage: {
                inputTokens: {
                  total: 1,
                  noCache: 1,
                  cacheRead: 0,
                  cacheWrite: 0,
                },
                outputTokens: { total: 1, text: 1, reasoning: 0 },
              },
            },
          ],
        }),
      }
    },
  })
  let environment = "PRODUCTION"
  const agent = chat.agent({
    id: "research-tool-test",
    storage: memoryTranscriptStorage(),
    tools,
    run: async ({ messages, streamText, tools, signal }) =>
      streamText({
        model,
        messages,
        tools: researchToolsForRun(tools, environment),
        stopWhen: isStepCount(3),
        abortSignal: signal,
      }),
  })
  const harness = mockChatAgent(agent, { chatId: "chat_search" })
  try {
    for (const id of ["baseline", "pilot", "fresh"]) {
      environment = id === "baseline" ? "PRODUCTION" : "DEVELOPMENT"
      await harness.sendMessage({
        id,
        role: "user",
        parts: [{ type: "text", text: "Find the tool" }],
      })
    }
  } finally {
    await harness.close()
  }
  assert.deepEqual(definitions[0].sort(), [
    "readReviews",
    "readSocialMedia",
    "requestComputerApproval",
    "searchAppTools",
  ])
  assert.deepEqual(definitions[1].sort(), [
    "requestComputerApproval",
    "searchAppTools",
    "searchResearchTools",
  ])
  assert.deepEqual(definitions[2].sort(), [
    "readSocialMedia",
    ...definitions[1],
  ])
  assert.deepEqual(definitions[3].sort(), definitions[1])
  assert.ok(sizes[1] < sizes[0])
  t.diagnostic(
    `First-step tool definitions in bytes, direct ${sizes[0]}, deferred ${sizes[1]}`
  )
})
