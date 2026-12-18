import assert from "node:assert/strict"
import test from "node:test"
import { APICallError, simulateReadableStream, streamText } from "ai"
import { MockLanguageModelV4 } from "ai/test"
import {
  modelTelemetryLabel,
  withFallback,
  reportableTurnError,
} from "../lib/model"
import { stepFields } from "../lib/model-telemetry"

test("only the serving model, cache buckets, token counts and latencies leave the step", async () => {
  const fail = new MockLanguageModelV4({
    provider: "anthropic",
    modelId: "claude-haiku-5-5",
    doStream: async () => {
      throw new Error("private failure")
    },
  })
  const fallback = new MockLanguageModelV4({
    provider: "private-provider",
    modelId: "glm-5-3-flash",
    doStream: async () => ({
      stream: simulateReadableStream({
        chunks: [
          { type: "stream-start", warnings: [] },
          { type: "text-start", id: "private-id" },
          { type: "text-delta", id: "private-id", delta: "private reply" },
          { type: "text-end", id: "private-id" },
          {
            type: "finish",
            finishReason: { unified: "stop", raw: "private reason" },
            usage: {
              inputTokens: {
                total: 12,
                noCache: 1,
                cacheRead: 10,
                cacheWrite: 1,
              },
              outputTokens: { total: 2, text: 2, reasoning: 0 },
            },
          },
        ],
      }),
    }),
  })
  const result = streamText({
    model: withFallback(fail, fallback, () => {}),
    prompt: "private question",
    maxRetries: 0,
  })
  const [step] = await result.steps
  const fields = stepFields("chat", step)
  assert.deepEqual(fields, {
    "ai.surface": "chat",
    "ai.provider": "neon",
    "ai.model": "glm-5-3-flash",
    "ai.response_ms": step.performance.responseTimeMs,
    "ai.first_output_ms": step.performance.timeToFirstOutputMs,
    "ai.input_tokens": 12,
    "ai.output_tokens": 2,
    "ai.cache_read_tokens": 10,
    "ai.cache_write_tokens": 1,
  })
  assert.ok(Number.isFinite(fields["ai.first_output_ms"]))
  assert.doesNotMatch(JSON.stringify(fields), /private/)
  const missing = stepFields("guard", {
    ...step,
    performance: { ...step.performance, timeToFirstOutputMs: undefined },
    usage: {
      ...step.usage,
      inputTokenDetails: {
        noCacheTokens: undefined,
        cacheReadTokens: 0,
        cacheWriteTokens: undefined,
      },
    },
  })
  assert.equal(missing["ai.cache_read_tokens"], 0)
  assert.ok(!("ai.cache_write_tokens" in missing))
  assert.ok(!("ai.first_output_ms" in missing))
})

test("account catalog identifiers and unknown providers cannot label telemetry", () => {
  assert.deepEqual(
    modelTelemetryLabel({
      provider: "chatgpt-plan.responses",
      modelId: "private",
    }),
    { "ai.provider": "chatgpt", "ai.model": "subscription" }
  )
  assert.deepEqual(
    modelTelemetryLabel({ provider: "private", modelId: "private" }),
    { "ai.provider": "other", "ai.model": "other" }
  )
})
test("turn reports replace SDK errors without retaining the request or cause", () => {
  const source = new APICallError({
    message: "private failure",
    url: "https://private.invalid",
    requestBodyValues: { prompt: "private content" },
    responseBody: "private response",
    statusCode: 429,
  })
  const error = reportableTurnError(source)
  assert.ok(error instanceof Error)
  assert.match(error.message, /429/)
  assert.doesNotMatch(JSON.stringify(error) + error.message, /private/)
  assert.equal(error.cause, undefined)
  const ordinary = new Error("storage unavailable")
  assert.equal(reportableTurnError(ordinary), ordinary)
})
