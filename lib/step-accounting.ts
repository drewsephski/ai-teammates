import type { LanguageModelUsage } from "ai"

// AI SDK 7 awaits onStepEnd but catches callback errors. Remember a failed
// write until prepareStep or the caller outside the stream can reject it.
// Never retry an ambiguous ledger write or forward its raw error to a tool.
export function createStepAccounting(
  onUsage: (usage: LanguageModelUsage, modelId: string) => Promise<void>
) {
  let failed = false
  return {
    async record(usage: LanguageModelUsage, modelId: string) {
      if (failed) return
      try {
        await onUsage(usage, modelId)
      } catch {
        failed = true
      }
    },
    get failed() {
      return failed
    },
    assertRecorded() {
      if (failed) throw new Error("Could not record model usage")
    },
  }
}
