import type { LanguageModelUsage, ModelMessage } from "ai"
import { chatModelBound, chatModelCost } from "@/lib/model"

// Millionths of a dollar per scan. Exploration is optional, so leave at
// least half the scan ceiling for ranking even if every source needs tools.
export const FOR_YOU_MODEL_BUDGET = 40_000
export const RANK_OUTPUT_TOKENS = 3000
export const EXPLORE_OUTPUT_TOKENS = 600

// The scan is sequential across model steps. Direct readers run concurrently
// but do not call a model. Recheck account headroom before every provider call.
export function createScanBudget(
  record: (amount: number, step: number) => Promise<void>,
  remaining: () => Promise<number>
) {
  let spent = 0
  let failure: Error | undefined
  function assertSettled() {
    if (failure) throw failure
    if (spent > FOR_YOU_MODEL_BUDGET)
      throw new Error("Recommendation search reached its budget")
  }
  return {
    assertSettled,
    async preflight(
      phase: "explore" | "rank",
      messages: ModelMessage[],
      instructions: unknown
    ) {
      assertSettled()
      const exploring = phase === "explore"
      const ceiling = exploring
        ? FOR_YOU_MODEL_BUDGET / 2
        : FOR_YOU_MODEL_BUDGET
      const outputTokens = exploring
        ? EXPLORE_OUTPUT_TOKENS
        : RANK_OUTPUT_TOKENS
      // Bound text by UTF-8 bytes, including previous tool calls and results.
      // Leave extra space for the two fixed tools or the ranking schema.
      const inputTokens =
        new TextEncoder().encode(JSON.stringify({ messages, instructions }))
          .length + 4096
      const bound = chatModelBound({
        inputTokens,
        outputTokens,
        totalTokens: inputTokens + outputTokens,
        inputTokenDetails: {
          noCacheTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: inputTokens,
        },
        outputTokenDetails: { textTokens: outputTokens, reasoningTokens: 0 },
      })
      if (spent + bound > ceiling)
        throw new Error("Recommendation search reached its budget")
      let available: number
      try {
        available = await remaining()
      } catch (cause) {
        failure = new Error("Could not check recommendation allowance", {
          cause,
        })
        throw failure
      }
      if (!(available >= bound))
        throw new Error("Recommendation search reached its budget")
    },
    async charge(usage: LanguageModelUsage, step: number, modelId: string) {
      // The SDK catches observer exceptions. Remember a failed booking until
      // prepareStep or the post-stream check can propagate it outside notify().
      try {
        const amount = chatModelCost(usage, modelId)
        spent += amount
        await record(amount, step)
      } catch (cause) {
        failure = new Error("Could not record recommendation usage", { cause })
      }
    },
  }
}
export type ScanBudget = ReturnType<typeof createScanBudget>
