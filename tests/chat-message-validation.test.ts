import assert from "node:assert/strict"
import { test } from "node:test"
import { Chat } from "@ai-sdk/react"
import type { UIMessageChunk } from "ai"
import {
  assertChatMessages,
  dataPartSchemas,
  messageMetadataSchema,
  safeChatStreamError,
} from "../lib/chat-message-validation"
import type { ChatUIMessage } from "../lib/sandbox-tools"

const usage = { spent: 25, credited: 0, chatgpt: false, failed: false }
const message = (parts: unknown[]) => ({
  id: "reply",
  role: "assistant",
  parts,
})
test("empty chats, interrupted replies and historical tools remain readable", async () => {
  await assertChatMessages([])
  await assertChatMessages([message([])])
  await assertChatMessages([
    message([
      {
        type: "tool-former",
        toolCallId: "tool",
        input: {},
        output: "done",
        state: "output-available",
      },
      { type: "data-future", data: { any: true } },
      { type: "data-turnUsage", data: usage },
      {
        type: "data-messageSeen",
        data: { messageId: "hi", seenAt: "2026-12-17T17:15:00Z" },
      },
    ]),
  ])
})
test("invalid transcript parts fail without copying their payload into errors", async () => {
  for (const bad of [
    { type: "text", text: 1 },
    { type: "data-turnUsage", data: { ...usage, credited: 26 } },
    { type: "data-messageSeen", data: { messageId: "m", seenAt: "bad" } },
    {
      type: "data-followUps",
      data: { botId: "b", suggestions: [{ prompt: "private" }] },
    },
    { type: "tool-bash", toolCallId: "t", state: "unknown" },
  ])
    await assert.rejects(
      assertChatMessages([message([bad])]),
      /^Error: Invalid chat (message|data)$/
    )
  await assert.rejects(
    assertChatMessages([{ ...message([]), metadata: { botId: 1 } }]),
    /Invalid chat message/
  )
})
test("SDK stream rejects malformed known chunks before they enter the chat", async () => {
  const chat = new Chat<ChatUIMessage>({
    dataPartSchemas,
    messageMetadataSchema,
    transport: {
      reconnectToStream: async () => null,
      sendMessages: async () =>
        new ReadableStream<UIMessageChunk>({
          start(controller) {
            controller.enqueue({
              type: "data-turnUsage",
              data: { ...usage, spent: -1, extra: "private rejected value" },
            })
            controller.close()
          },
        }),
    },
  })
  await chat.sendMessage({ text: "test" })
  assert.equal(chat.status, "error")
  assert.ok(chat.error)
  assert.match(chat.error.message, /private rejected value/)
  const safe = safeChatStreamError(chat.error)
  assert.doesNotMatch(
    safe.message + JSON.stringify(safe),
    /private rejected value/
  )
  assert.equal(safe.cause, undefined)
  const ordinary = new Error("usage limit")
  assert.equal(safeChatStreamError(ordinary), ordinary)
  assert.equal(
    chat.messages.some((m) => m.parts.some((p) => p.type === "data-turnUsage")),
    false
  )
})
