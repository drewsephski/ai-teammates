import { createStepAccounting } from "@/lib/step-accounting"
import { observeModelStep } from "@/lib/model-telemetry"
import {
  Output,
  streamText,
  type LanguageModel,
  type LanguageModelUsage,
} from "ai"
import {
  followUpContext,
  followUpInstructions,
  followUpsSchema,
  parseFollowUps,
} from "@/lib/chat-follow-ups"
import type { ChatUIMessage } from "@/lib/sandbox-tools"
import { followUpModel, reportModelStreamError } from "@/lib/model"

// This is a separate, tool-free suggestion call, not the managed chat turn.
// The caller selects the model based on the account's AI permission.
export async function generateChatFollowUps({
  model = followUpModel(),
  messages,
  profile,
  capabilities,
  signal,
  onUsage,
}: {
  model?: LanguageModel
  messages: ChatUIMessage[]
  profile: string
  capabilities?: {
    computer: boolean
    connectedApps: boolean
    webSearch: boolean
  }
  signal: AbortSignal
  onUsage: (usage: LanguageModelUsage, modelId: string) => Promise<void>
}) {
  const accounting = createStepAccounting(onUsage)
  const result = streamText({
    model,
    instructions: followUpInstructions,
    onError: reportModelStreamError,
    prompt: JSON.stringify({
      teammate: profile.slice(0, 3000),
      capabilities: capabilities ?? {
        computer: false,
        connectedApps: false,
        webSearch: false,
      },
      conversation: followUpContext(messages),
    }),
    // The limit includes reasoning tokens, not just the short JSON response.
    maxOutputTokens: 1500,
    output: Output.object({ schema: followUpsSchema }),
    maxRetries: 0,
    abortSignal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
    onStepEnd: async (step) => {
      observeModelStep("follow-ups", step)
      return accounting.record(step.usage, step.model.modelId)
    },
  })
  const finishReason = await result.finishReason
  accounting.assertRecorded()
  if (finishReason !== "stop")
    throw new Error(`Follow-up generation ended with ${finishReason}`)
  // Let the caller report invalid output instead of silently hiding failures.
  return parseFollowUps(await result.output)
}
