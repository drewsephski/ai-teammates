import * as Sentry from "@sentry/node"
import type { StepResult, ToolSet } from "ai"
import { modelTelemetryLabel } from "@/lib/model"

type Surface =
  | "chat"
  | "consultation"
  | "guard"
  | "follow-ups"
  | "for-you-explore"
  | "for-you-rank"
type Step = Pick<StepResult<ToolSet>, "model" | "performance" | "usage">

// Don't forward SDK events. They include prompts, credentials in metadata,
// tool call IDs and provider responses. Use the serving model after fallback.
export function stepFields(
  surface: Surface,
  { model, performance, usage }: Step
) {
  const { cacheReadTokens, cacheWriteTokens } = usage.inputTokenDetails ?? {}
  return {
    "ai.surface": surface,
    ...modelTelemetryLabel(model),
    "ai.response_ms": performance.responseTimeMs,
    ...(performance.timeToFirstOutputMs !== undefined && {
      "ai.first_output_ms": performance.timeToFirstOutputMs,
    }),
    ...(usage.inputTokens !== undefined && {
      "ai.input_tokens": usage.inputTokens,
    }),
    ...(usage.outputTokens !== undefined && {
      "ai.output_tokens": usage.outputTokens,
    }),
    ...(cacheReadTokens !== undefined && {
      "ai.cache_read_tokens": cacheReadTokens,
    }),
    ...(cacheWriteTokens !== undefined && {
      "ai.cache_write_tokens": cacheWriteTokens,
    }),
  }
}

// Observability must never skip a usage callback or turn a success into
// a retry. In particular, onStepEnd errors may be swallowed by the SDK.
export function observeModelStep(surface: Surface, step: Step) {
  try {
    Sentry.logger.info("Model step finished", stepFields(surface, step))
  } catch {
    // Never log the failed log payload.
  }
}

export function observeEmbedding(tokens: number | undefined) {
  if (tokens === undefined) return
  try {
    Sentry.logger.info("Memory embedding finished", {
      "ai.input_tokens": tokens,
    })
  } catch {
    // Don't fail memory updates on a logging failure.
  }
}
