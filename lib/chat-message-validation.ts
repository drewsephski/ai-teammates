import { AISDKError, safeValidateUIMessages } from "ai"
import { z } from "zod"
import { mentionsSchema } from "./composer"
import { followUpsSchema } from "./chat-follow-ups"

const id = z.string().min(1)
export const messageMetadataSchema = z
  .looseObject({
    botId: id.optional(),
    questionId: id.optional(),
    displayPrompt: z.string().optional(),
    mentions: mentionsSchema.optional(),
  })
  .optional()

// The React hook looks up the suffix of each data-* chunk. Keep new fields
// additive so this also works when one client is ahead of the other.
export const dataPartSchemas = {
  messageSeen: z.looseObject({
    messageId: id,
    seenAt: z.iso.datetime({ offset: true }),
  }),
  followUps: followUpsSchema.extend({ botId: id }),
  turnUsage: z
    .looseObject({
      spent: z.int().nonnegative(),
      credited: z.int().nonnegative(),
      chatgpt: z.boolean(),
      failed: z.boolean(),
      stop: z.enum(["budget", "loop"]).optional(),
      budget: z.int().positive().optional(),
    })
    .refine(({ spent, credited }) => credited <= spent),
}

// Validate shape independently from current tool availability. A transcript
// can include tools that have since been disconnected. Validate known data
// parts separately because passing dataSchemas to the batch validator rejects
// all future data-* types. Never include the failing payload in an error.
export async function assertChatMessages(messages: unknown) {
  if (Array.isArray(messages) && !messages.length) return
  const result = await safeValidateUIMessages({
    messages,
    metadataSchema: messageMetadataSchema,
  })
  if (!result.success) throw new Error("Invalid chat message")
  for (const message of result.data) {
    if (!message.id) throw new Error("Invalid chat message")
    for (const part of message.parts) {
      if (!part.type.startsWith("data-") || !("data" in part)) continue
      const name = part.type.slice(5)
      if (
        Object.hasOwn(dataPartSchemas, name) &&
        !dataPartSchemas[name as keyof typeof dataPartSchemas].safeParse(
          part.data
        ).success
      )
        throw new Error("Invalid chat data")
    }
  }
}

// The SDK includes rejected metadata and data values in its error message.
// Keep them out of diagnostics and connection-recovery classification.
export function safeChatStreamError(error: Error) {
  return AISDKError.isInstance(error) ? new Error("Invalid chat stream") : error
}
