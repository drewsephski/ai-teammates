import {
  mapToolResults,
  splitMessages,
  validateModelMessages,
  type ModelMessage,
} from "ai"

// Only completed public research is repeatable. Keep private data, file
// reads, writes, approvals and failed or provider-executed calls intact.
const research = new Set([
  "searchWeb",
  "readWebPage",
  "readReviews",
  "readSocialMedia",
])
const HISTORY_CHARS = 24_000
const EXCERPT_CHARS = 2_000
const OMITTED =
  "[Earlier research shortened. Verify against the source before quoting.]"

// Only change the inference view. Never write excerpts to the transcript.
export function compactChatHistory(messages: ModelMessage[]) {
  const { older, recent, system, custom } = splitMessages({
    messages,
    keepRecentExchanges: 6,
    keepCurrentTurn: true,
  })
  if (!older.length) return messages
  const reads: { toolCallId: string; text: string }[] = []
  let total = 0
  for (const message of older) {
    if (message.role !== "tool") continue
    for (const part of message.content) {
      if (
        part.type !== "tool-result" ||
        !research.has(part.toolName) ||
        part.output.type !== "json"
      )
        continue
      const value = part.output.value
      if (
        !value ||
        typeof value !== "object" ||
        !("status" in value) ||
        value.status !== "completed"
      )
        continue
      const text = JSON.stringify(value)
      reads.push({ toolCallId: part.toolCallId, text })
      total += text.length
    }
  }
  if (total <= HISTORY_CHARS) return messages

  // Spend the excerpt budget newest first. Omission notices don't count
  // against it, so a call always has an explicit result, even at zero.
  const replacements = new Map<string, string>()
  let remaining = HISTORY_CHARS
  for (const { toolCallId, text } of reads.reverse()) {
    const length = Math.min(remaining, EXCERPT_CHARS, text.length)
    remaining -= length
    if (length === text.length) continue
    const excerpt = text.slice(0, length).toWellFormed()
    replacements.set(toolCallId, excerpt ? `${excerpt}\n${OMITTED}` : OMITTED)
  }
  const compacted = mapToolResults(older, ({ toolCallId }) => {
    const value = replacements.get(toolCallId)
    if (value !== undefined) return { type: "text", value }
  })
  const next = [...system, ...custom, ...compacted, ...recent]
  // Legacy histories may contain incomplete pairs or duplicate IDs.
  return validateModelMessages({ messages: next, previousMessages: messages })
    .valid
    ? next
    : messages
}
