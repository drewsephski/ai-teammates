import assert from "node:assert/strict"
import test from "node:test"
import { validateModelMessages, type ModelMessage } from "ai"
import { compactChatHistory } from "../lib/chat-context-compaction"

function read(
  id: string,
  size = 30000,
  toolName = "readWebPage",
  status = "completed"
): ModelMessage[] {
  return [
    {
      role: "assistant",
      content: [{ type: "tool-call", toolCallId: id, toolName, input: {} }],
    },
    {
      role: "tool",
      content: [
        {
          type: "tool-result",
          toolCallId: id,
          toolName,
          output: { type: "json", value: { status, text: "x".repeat(size) } },
        },
      ],
    },
  ]
}
const recent: ModelMessage[] = [
  { role: "user", content: "Previous question" },
  ...read("recent"),
  { role: "assistant", content: "Previous answer" },
  { role: "user", content: "Next question" },
  { role: "assistant", content: "Next answer" },
  { role: "user", content: "Current question" },
]

test("small or recent research stays intact", () => {
  const messages = [...read("small", 100), ...recent]
  assert.equal(compactChatHistory(messages), messages)
})

test("research excerpts favor newer results without changing the transcript or pending call", (t) => {
  const older = Array.from({ length: 14 }, (_, i) =>
    read(String(i), 4000, "readReviews")
  ).flat()
  const active: ModelMessage[] = [
    { role: "user", content: "Current question" },
    ...Array.from({ length: 7 }, (_, i) => read("active" + i, 4000)).flat(),
    read("pending")[0],
  ]
  const messages = [...older, ...active]
  const original = structuredClone(messages)
  const next = compactChatHistory(messages)
  assert.deepEqual(messages, original)
  assert.equal(next.length, messages.length)
  assert.equal(
    validateModelMessages({ messages: next, previousMessages: messages }).valid,
    true
  )
  assert.deepEqual(next.slice(older.length), active)
  assert.equal(next[0], messages[0])
  assert.match(JSON.stringify(next[1]), /Earlier research shortened/)
  assert.doesNotMatch(JSON.stringify(next[1]), /xxx/)
  assert.match(JSON.stringify(next[older.length - 1]), /xxx/)
  const excerpts =
    JSON.stringify(next.slice(0, older.length)).match(/x{100,}/g) ?? []
  assert.equal(excerpts.length, 12)
  assert.ok(excerpts.join("").length <= 24000)
  assert.equal(compactChatHistory(next), next)
  t.diagnostic(
    `Serialized history in bytes before ${Buffer.byteLength(JSON.stringify(messages))}, after ${Buffer.byteLength(JSON.stringify(next))}`
  )
})

test("only successful public research is shortened, preserving writes and approval pairs", () => {
  const protectedMessages: ModelMessage[] = [
    ...read("failed", 30000, "searchWeb", "failed"),
    ...read("write", 30000, "writeFile"),
    ...read("private", 30000, "readFile"),
    {
      role: "assistant",
      content: [
        {
          type: "tool-call",
          toolCallId: "approval",
          toolName: "executeAppTool",
          input: {},
        },
        {
          type: "tool-approval-request",
          approvalId: "decision",
          toolCallId: "approval",
        },
      ],
    },
    {
      role: "tool",
      content: [
        {
          type: "tool-approval-response",
          approvalId: "decision",
          approved: false,
        },
        {
          type: "tool-result",
          toolCallId: "approval",
          toolName: "executeAppTool",
          output: { type: "execution-denied" },
        },
      ],
    },
  ]
  const messages = [...protectedMessages, ...read("success"), ...recent]
  const next = compactChatHistory(messages)
  assert.deepEqual(next.slice(0, protectedMessages.length), protectedMessages)
  assert.match(
    JSON.stringify(next[protectedMessages.length + 1]),
    /Earlier research shortened/
  )
})

test("invalid older pairs pass through unchanged", () => {
  const messages = [read("orphan")[1], ...recent]
  assert.equal(compactChatHistory(messages), messages)
})
