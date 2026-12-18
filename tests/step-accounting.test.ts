import assert from "node:assert/strict"
import test from "node:test"
import { isStepCount, simulateReadableStream, streamText, tool } from "ai"
import { MockLanguageModelV4 } from "ai/test"
import { z } from "zod"
import { createStepAccounting } from "../lib/step-accounting"
import { stepWaitsForPerson } from "../lib/turn-continuation"

for (const scenario of ["failed hold", "takeover"] as const) {
  test(`a ${scenario} prevents the SDK from starting the next step`, async () => {
    const model = new MockLanguageModelV4({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            {
              type: "tool-call",
              toolName: "readScreen",
              toolCallId: "call",
              input: "{}",
            },
            {
              type: "finish",
              finishReason: { unified: "tool-calls", raw: "tool-calls" },
              usage: {
                inputTokens: {
                  total: 2,
                  noCache: 2,
                  cacheRead: 0,
                  cacheWrite: 0,
                },
                outputTokens: { total: 1, text: 1, reasoning: 0 },
              },
            },
          ],
        }),
      }),
    })
    let attempts = 0
    const accounting = createStepAccounting(async () => {
      attempts++
      if (scenario === "failed hold") throw new Error("ledger unavailable")
    })
    let waiting = false
    const result = streamText({
      model,
      prompt: "Read the screen",
      tools: {
        readScreen: tool({
          inputSchema: z.object({}),
          execute: async () =>
            scenario === "takeover"
              ? { status: "busy", heldBy: "you" }
              : { status: "completed" },
        }),
      },
      prepareStep: () => {
        accounting.assertRecorded()
        return {}
      },
      onStepEnd: async (step) => {
        waiting = stepWaitsForPerson(step.toolResults)
        await accounting.record(step.usage, step.model.modelId)
      },
      onError: () => {},
      stopWhen: [() => waiting, isStepCount(2)],
    })
    await result.text
    assert.equal(waiting, scenario === "takeover")
    assert.equal(accounting.failed, scenario === "failed hold")
    assert.equal(attempts, 1)
    assert.equal(model.doStreamCalls.length, 1)
  })
}
