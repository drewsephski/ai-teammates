import { locals } from "@trigger.dev/sdk"
import { chat } from "@trigger.dev/sdk/ai"
import { and, eq, inArray, isNull, lt, sql } from "drizzle-orm"
import { nanoid } from "nanoid"
import type { FilePart, ModelMessage, UIMessage } from "ai"
import { db } from "@/db"
import {
  chatAttachments,
  chatContentKeys,
  chats,
  chatTranscripts,
} from "@/db/schema"
import { HttpError } from "@/lib/api-response"
import { ensureChatContentKey, openChatMessages } from "@/lib/chat-content-key"
import { assertWorkerChatSession } from "@/lib/chat-session-context"
import { assertChatMessages } from "@/lib/chat-message-validation"
import {
  chatContentKeyBytes,
  isSealedMessage,
  openMessage,
  sealMessage,
} from "@/lib/chat-content-seal"
import {
  attachmentId,
  chatAttachmentReferences,
  attachmentNameSchema,
  attachmentTypeSchema,
  attachmentUrl,
  MAX_ATTACHMENTS,
  MAX_ATTACHMENT_BYTES,
  MAX_CHAT_ATTACHMENT_BYTES,
  MAX_MESSAGE_ATTACHMENT_BYTES,
  validAttachmentBytes,
} from "@/lib/chat-attachment-policy"

const currentAttachmentIds = locals.create<string[]>(
  "krafty-current-attachment-ids"
)
const rejectedAttachmentInput = locals.create<UIMessage[]>(
  "krafty-rejected-attachment-input"
)

// Tools are resolved before validation, including turns with no incoming delta
// (regenerate). Never reuse a preceding turn's list of required references.
export function resetChatAttachmentInput() {
  locals.set(currentAttachmentIds, [])
  locals.set(rejectedAttachmentInput, undefined)
}

export function currentChatAttachmentIds() {
  return locals.get(currentAttachmentIds) ?? []
}

export async function validateWorkerChatMessages<T extends UIMessage>(
  chatId: string,
  messages: T[]
) {
  assertWorkerChatSession(chatId)
  try {
    const opened = await openChatMessages(chatId, messages)
    await assertChatMessages(opened)
    const refs = chatAttachmentReferences(opened)
    if (refs.some((ids) => ids.length)) {
      const [owned] = await db
        .select({ userId: chats.userId })
        .from(chats)
        .where(eq(chats.id, chatId))
      if (!owned) throw new Error("Chat not found")
      locals.set(
        currentAttachmentIds,
        await validateChatAttachmentMessages(owned.userId, chatId, opened)
      )
    }
    return opened
  } catch (error) {
    locals.set(rejectedAttachmentInput, chat.history.all())
    chat.endRun()
    throw error
  }
}

// SDK 4.7.4 folds rejected wire input into its error-path snapshot. Override
// that snapshot before saving, so a rejected foreign/external reference cannot
// poison subsequent turns. The SDK still delivers this turn's error to the UI.
export async function recoverRejectedChatAttachmentInput() {
  const rejected = locals.get(rejectedAttachmentInput)
  if (!rejected) return false
  await chat.setMessages(rejected)
  return true
}

export async function assertAttachmentChat(userId: string, chatId: string) {
  const [chat] = await db
    .select({ id: chats.id })
    .from(chats)
    .where(and(eq(chats.id, chatId), eq(chats.userId, userId)))
  if (!chat) throw new Error("Chat not found")
}

export async function storeChatAttachment(
  userId: string,
  chatId: string,
  input: { filename: string; mediaType: string; bytes: Uint8Array }
) {
  await assertAttachmentChat(userId, chatId)
  const filename = attachmentNameSchema.parse(input.filename)
  const mediaType = attachmentTypeSchema.parse(input.mediaType)
  if (!validAttachmentBytes(input.bytes, mediaType))
    throw new HttpError(
      415,
      "unsupported_media_type",
      "Choose a supported file up to 10 MB"
    )
  const key = await ensureChatContentKey(chatId)
  if (!key) throw new Error("Chat not found")
  const id = nanoid()
  const sealed = sealMessage(
    {
      id,
      role: "user",
      parts: [
        { type: "text", text: Buffer.from(input.bytes).toString("base64") },
      ],
    },
    chatId,
    key
  ).parts
  await db.transaction(async (tx) => {
    // Serialize quota checks across parallel uploads to the same chat.
    const [owned] = await tx
      .select({ id: chats.id })
      .from(chats)
      .where(and(eq(chats.id, chatId), eq(chats.userId, userId)))
      .for("update")
    if (!owned) throw new Error("Chat not found")
    // Reclaim abandoned draft uploads, including uploads whose response was
    // lost. Validated files are pinned before transcript persistence.
    const stale = await tx
      .select({ id: chatAttachments.id })
      .from(chatAttachments)
      .where(
        and(
          eq(chatAttachments.chatId, chatId),
          isNull(chatAttachments.referencedAt),
          lt(
            chatAttachments.createdAt,
            new Date(Date.now() - 24 * 60 * 60 * 1000)
          )
        )
      )
    // Only stale candidates need the transcript check. Keep it under the
    // chat lock so a concurrent transcript save cannot race the deletion.
    if (stale.length) {
      const [transcript] = await tx
        .select({ entries: chatTranscripts.entries })
        .from(chatTranscripts)
        .where(eq(chatTranscripts.chatId, chatId))
      const saved = JSON.stringify(transcript?.entries ?? [])
      const abandoned = stale
        .filter((file) => !saved.includes(attachmentUrl(file.id)))
        .map((file) => file.id)
      if (abandoned.length)
        await tx
          .delete(chatAttachments)
          .where(
            and(
              eq(chatAttachments.chatId, chatId),
              inArray(chatAttachments.id, abandoned)
            )
          )
    }
    const [usage] = await tx
      .select({
        bytes: sql<number>`coalesce(sum(${chatAttachments.size}), 0)`,
        count: sql<number>`count(*)`,
      })
      .from(chatAttachments)
      .where(eq(chatAttachments.chatId, chatId))
    if (
      Number(usage.bytes) + input.bytes.length > MAX_CHAT_ATTACHMENT_BYTES ||
      Number(usage.count) >= 100
    )
      throw new HttpError(
        413,
        "payload_too_large",
        "This chat has reached its attachment limit. Start a new chat."
      )
    await tx.insert(chatAttachments).values({
      id,
      chatId,
      filename,
      mediaType,
      size: input.bytes.length,
      sealed,
    })
  })
  return {
    id,
    filename,
    mediaType,
    size: input.bytes.length,
    url: attachmentUrl(id),
  }
}

// Called after the worker binds the session and opens the incoming delta.
// Lock order is always chat first, then attachment rows, as in draft cleanup.
export async function validateChatAttachmentMessages(
  userId: string,
  chatId: string,
  messages: readonly UIMessage[]
) {
  const groups = chatAttachmentReferences(messages)
  const ids = [...new Set(groups.flat())]
  if (!ids.length) return ids
  await db.transaction(async (tx) => {
    const [owned] = await tx
      .select({ id: chats.id })
      .from(chats)
      .where(and(eq(chats.id, chatId), eq(chats.userId, userId)))
      .for("update")
    if (!owned) throw new Error("Chat not found")
    const files = await tx
      .select({ id: chatAttachments.id, size: chatAttachments.size })
      .from(chatAttachments)
      .where(
        and(
          eq(chatAttachments.chatId, chatId),
          inArray(chatAttachments.id, ids)
        )
      )
    const sizes = new Map(files.map((file) => [file.id, file.size]))
    if (ids.some((id) => !sizes.has(id)))
      throw new Error("Attachment not found")
    if (
      groups.some(
        (group) =>
          group.reduce((total, id) => total + sizes.get(id)!, 0) >
          MAX_MESSAGE_ATTACHMENT_BYTES
      )
    )
      throw new Error("Too many attachments in this message")
    await tx
      .update(chatAttachments)
      .set({ referencedAt: new Date() })
      .where(
        and(
          eq(chatAttachments.chatId, chatId),
          inArray(chatAttachments.id, ids),
          isNull(chatAttachments.referencedAt)
        )
      )
  })
  return ids
}

type OpenedFile = Pick<
  typeof chatAttachments.$inferSelect,
  "id" | "filename" | "mediaType" | "size"
> & { base64: string }

// One or two uploads always fit in a single payload read. For longer histories
// plan batches by stored size to avoid loading 100 MiB of ciphertext at once.
async function attachmentBatches(
  userId: string,
  chatId: string,
  ids: string[]
) {
  if (ids.length * MAX_ATTACHMENT_BYTES <= MAX_MESSAGE_ATTACHMENT_BYTES)
    return [ids]
  const rows = await db
    .select({ id: chatAttachments.id, size: chatAttachments.size })
    .from(chatAttachments)
    .innerJoin(chats, eq(chatAttachments.chatId, chats.id))
    .where(
      and(
        eq(chats.userId, userId),
        eq(chats.id, chatId),
        inArray(chatAttachments.id, ids)
      )
    )
  const sizes = new Map(rows.map(({ id, size }) => [id, size]))
  const batches: string[][] = []
  let batch: string[] = []
  let bytes = 0
  for (const id of ids) {
    const size = sizes.get(id) ?? 0
    if (bytes + size > MAX_MESSAGE_ATTACHMENT_BYTES) {
      batches.push(batch)
      batch = []
      bytes = 0
    }
    batch.push(id)
    bytes += size
  }
  batches.push(batch)
  return batches
}

async function readAttachmentFiles(
  userId: string,
  chatId: string,
  ids: string[],
  history?: { requiredIds: readonly string[] }
) {
  const files = new Map<string, OpenedFile>()
  const batches = await attachmentBatches(userId, chatId, ids)
  for (const group of batches) {
    // A left join distinguishes a missing file from a missing or foreign chat.
    const rows = await db
      .select({ key: chatContentKeys.key, file: chatAttachments })
      .from(chats)
      .leftJoin(chatContentKeys, eq(chatContentKeys.chatId, chats.id))
      .leftJoin(
        chatAttachments,
        and(
          eq(chatAttachments.chatId, chats.id),
          inArray(chatAttachments.id, group)
        )
      )
      .where(and(eq(chats.id, chatId), eq(chats.userId, userId)))
    if (!rows.length) throw new Error("Chat not found")
    if (!rows[0].file) continue
    if (!rows[0].key) throw new Error("Invalid chat content key")
    const key = chatContentKeyBytes(rows[0].key)
    for (const { file } of rows) {
      if (!file) continue
      const { id, filename, mediaType, size, sealed } = file
      const message = { id, role: "user", parts: sealed }
      if (!isSealedMessage(message)) throw new Error("Invalid attachment")
      const opened = openMessage(message, chatId, key)
      const part = opened.parts[0] as { text: string }
      if (typeof part.text !== "string") throw new Error("Invalid attachment")
      files.set(id, { id, filename, mediaType, size, base64: part.text })
    }
  }
  const missing = ids.filter((id) => !files.has(id))
  if (missing.length) {
    if (!history || missing.some((id) => history.requiredIds.includes(id)))
      throw new Error("Attachment not found")
    // Only genuinely missing historical uploads can become placeholders.
    // Never read payloads from another chat, even for the same owner.
    const [foreign] = await db
      .select({ id: chatAttachments.id })
      .from(chatAttachments)
      .where(inArray(chatAttachments.id, missing))
      .limit(1)
    if (foreign) throw new Error("Attachment not found")
  }
  return files
}

export async function readStoredAttachment(
  userId: string,
  chatId: string,
  id: string
) {
  const files = await readAttachmentFiles(userId, chatId, [id])
  const { base64, ...file } = files.get(id)!
  return { ...file, bytes: Buffer.from(base64, "base64") }
}

function modelAttachmentId({ data }: FilePart) {
  const url =
    data instanceof URL
      ? data.toString()
      : typeof data === "object" &&
          data !== null &&
          "type" in data &&
          data.type === "url" &&
          "url" in data
        ? String(data.url)
        : typeof data === "string" && /^https?:/.test(data)
          ? data
          : undefined
  if (!url) return
  const id = attachmentId(url)
  if (!id) throw new Error("Use an uploaded chat attachment")
  return id
}

// Runs only after ownership checks, immediately before model generation. The
// stored transcript and Trigger streams keep references, never upload bytes.
export async function hydrateChatAttachments(
  userId: string,
  chatId: string,
  messages: ModelMessage[],
  history?: { requiredIds: readonly string[] }
): Promise<ModelMessage[]> {
  const references = new Map<FilePart, string>()
  for (const message of messages) {
    if (message.role !== "user" || typeof message.content === "string") continue
    let count = 0
    for (const part of message.content) {
      if (part.type !== "file") continue
      const id = modelAttachmentId(part)
      if (!id) continue
      if (++count > MAX_ATTACHMENTS)
        throw new Error("Too many attachments in this message")
      references.set(part, id)
    }
  }
  if (!references.size) return messages
  const files = await readAttachmentFiles(
    userId,
    chatId,
    [...new Set(references.values())],
    history
  )
  const output: ModelMessage[] = []
  for (const message of messages) {
    if (message.role !== "user" || typeof message.content === "string") {
      output.push(message)
      continue
    }
    let total = 0
    const content = []
    for (const part of message.content) {
      const id = part.type === "file" && references.get(part)
      if (!id) {
        content.push(part)
        continue
      }
      const file = files.get(id)
      if (!file) {
        content.push({
          type: "text" as const,
          text: "[Earlier attachment unavailable; ask the person to attach it again]",
        })
        continue
      }
      total += file.size
      if (total > MAX_MESSAGE_ATTACHMENT_BYTES)
        throw new Error("Too many attachments in this message")
      if (
        file.mediaType.startsWith("text/") ||
        file.mediaType === "application/json"
      ) {
        // Bound text independently of upload size to protect the model context.
        const text = Buffer.from(file.base64, "base64").toString("utf8")
        content.push({
          type: "text" as const,
          text: `Attached context: ${file.filename}\n${text.slice(0, 60000)}${text.length > 60000 ? "\n[Remaining file content omitted: 60,000 character limit]" : ""}`,
        })
      } else
        content.push({
          type: "file" as const,
          filename: file.filename,
          mediaType: file.mediaType,
          data: { type: "data" as const, data: file.base64 },
        })
    }
    output.push({ ...message, content })
  }
  return output
}

// Discarding a draft cannot remove a file already present in the transcript.
export async function discardChatAttachment(
  userId: string,
  chatId: string,
  id: string
) {
  await assertAttachmentChat(userId, chatId)
  await db.transaction(async (tx) => {
    const [owned] = await tx
      .select({ id: chats.id })
      .from(chats)
      .where(and(eq(chats.id, chatId), eq(chats.userId, userId)))
      .for("update")
    if (!owned) throw new Error("Chat not found")
    const [transcript] = await tx
      .select({ entries: chatTranscripts.entries })
      .from(chatTranscripts)
      .where(eq(chatTranscripts.chatId, chatId))
    const [file] = await tx
      .select({ referencedAt: chatAttachments.referencedAt })
      .from(chatAttachments)
      .where(
        and(eq(chatAttachments.id, id), eq(chatAttachments.chatId, chatId))
      )
    if (
      file?.referencedAt ||
      JSON.stringify(transcript?.entries ?? []).includes(attachmentUrl(id))
    )
      throw new HttpError(
        409,
        "conflict",
        "This attachment is already part of a message"
      )
    await tx
      .delete(chatAttachments)
      .where(
        and(eq(chatAttachments.id, id), eq(chatAttachments.chatId, chatId))
      )
  })
}
