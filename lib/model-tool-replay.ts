// Failed tool calls can retain the model's raw, malformed JSON in history.
// Keep the failure and call ID, but give the provider valid object arguments
// when replaying it. This never retries or executes the failed operation.
type ReplayPart = {
  type: string
  toolCallId?: string
  input?: unknown
  output?: { type: string }
}
type ReplayMessage = { role: string; content: string | ReplayPart[] }

export function normalizeFailedToolCalls<T extends ReplayMessage>(
  prompt: T[]
): T[] {
  const failed = new Set(
    prompt.flatMap((message) =>
      message.role === "tool" && typeof message.content !== "string"
        ? message.content.flatMap((part) =>
            part.type === "tool-result" &&
            (part.output?.type === "error-text" ||
              part.output?.type === "error-json")
              ? [part.toolCallId]
              : []
          )
        : []
    )
  )
  if (failed.size === 0) return prompt

  return prompt.map((message): T => {
    if (message.role !== "assistant" || typeof message.content === "string")
      return message
    return {
      ...message,
      content: message.content.map((part) => {
        if (part.type !== "tool-call" || !failed.has(part.toolCallId))
          return part
        let input: unknown = part.input
        if (typeof input === "string") {
          try {
            input = JSON.parse(input)
          } catch {
            input = undefined
          }
        }
        return {
          ...part,
          input:
            input !== null && typeof input === "object" && !Array.isArray(input)
              ? input
              : {},
        }
      }),
    }
  })
}

const EARLIER_IMAGE = "[An image from earlier in the chat, not shown here]"

type PromptPart = {
  type: string
  mediaType?: string
  output?: { type: string; value?: PromptPart[] }
}

// Images are user `file` parts, and tool screenshots are `file-data` or
// `image-data` for the gateway's older provider and `file` for Anthropic's.
function isImage(part: PromptPart) {
  return (
    ["file", "file-data", "image-data"].includes(part.type) &&
    !!part.mediaType?.startsWith("image/")
  )
}

// Images before the current turn become placeholders
export function withoutEarlierImages<P extends readonly { role: string }[]>(
  prompt: P
): P {
  const start = prompt.findLastIndex((message) => message.role === "user")
  return prompt.map((message, index) => {
    const content = (message as { content?: unknown }).content
    if (index >= start || !Array.isArray(content)) return message
    if (message.role === "user")
      return {
        ...message,
        content: (content as PromptPart[]).map((part) =>
          isImage(part) ? { type: "text", text: EARLIER_IMAGE } : part
        ),
      }
    if (message.role !== "tool") return message
    return {
      ...message,
      content: (content as PromptPart[]).map((part) => {
        if (part.type !== "tool-result" || part.output?.type !== "content")
          return part
        return {
          ...part,
          output: {
            ...part.output,
            value: part.output.value?.map((item) =>
              isImage(item) ? { type: "text", text: EARLIER_IMAGE } : item
            ),
          },
        }
      }),
    }
  }) as unknown as P
}
