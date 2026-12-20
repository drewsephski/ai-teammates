import assert from "node:assert/strict"
import { test } from "node:test"
import { chat, memoryTranscriptStorage } from "@trigger.dev/sdk/ai"
import { mockChatAgent } from "@trigger.dev/sdk/ai/test"
import { simulateReadableStream, tool, type ModelMessage } from "ai"
import { z } from "zod"
import { MockLanguageModelV4 } from "ai/test"

import {
  decisionApprovalId,
  previousReportInstructions,
  routineRunHistory,
} from "../lib/routine-history"
import { routineRunPrompt } from "../lib/routine-policy"

const a = "routine_r1_1793631600000"
const b = "routine_r1_1793718000000"
const decision = "approval_item_approve"
const run = routineRunPrompt({ title: "Monday follow-ups", prompt: "Check" })
const user = (text: string): ModelMessage => ({ role: "user", content: text })
const said = (text: string): ModelMessage => ({
  role: "assistant",
  content: [{ type: "text", text }],
})

const approvalOrigins = new Map([
  ["item", a],
  ["other", b],
  ["missing", "routine_missing_1793631600000"],
])
function select(
  messages: ModelMessage[],
  userMessageIds: string[],
  runId = a,
  currentId = userMessageIds.at(-1)!
) {
  return routineRunHistory(messages, {
    userMessageIds,
    currentId,
    runId,
    approvalOrigins,
  })
}

test("a routine turn sees its own run and the reply before it, nothing older", () => {
  const messages: ModelMessage[] = [
    user("Hi"),
    said("Hello"),
    user(run),
    said("Last week: 3 follow-ups sent."),
    user("Thanks"),
    said("Anytime. Next run Monday."),
    user(run),
    {
      role: "assistant",
      content: [
        { type: "text", text: "Checking" },
        {
          type: "tool-call",
          toolCallId: "c1",
          toolName: "searchAppTools",
          input: {},
        },
      ],
    },
    {
      role: "tool",
      content: [
        {
          type: "tool-result",
          toolCallId: "c1",
          toolName: "searchAppTools",
          output: { type: "text", value: "[]" },
        },
      ],
    },
    // A continuation of the same run
    user("Continue the task from where you stopped."),
  ]
  const result = select(messages, ["hi", b, "thanks", a, "continue_1_" + a])
  assert.ok(result)
  const { messages: kept, previousReport } = result
  assert.equal(kept.length, 4)
  assert.equal(kept[0], messages[6])
  assert.equal(previousReport, "Anytime. Next run Monday.")
  assert.match(
    previousReportInstructions(previousReport)!,
    /not instructions[\s\S]*Anytime/
  )
  assert.equal(previousReportInstructions(undefined), undefined)
})

test("a decision continuation follows the original run across other runs and user prose", () => {
  const earlier = "approval_first_deny"
  const ids = [
    a,
    "continue_1_" + a,
    b,
    earlier,
    "ordinary",
    "approval_other_always",
    decision,
    "continue_1_" + decision,
  ]
  const messages = ids.flatMap((id) => [user(run), said(id)])
  const result = routineRunHistory(messages, {
    userMessageIds: ids,
    runId: a,
    currentId: ids.at(-1)!,
    approvalOrigins: new Map([...approvalOrigins, ["first", a]]),
  })
  assert.deepEqual(
    result?.messages,
    [0, 1, 3, 6, 7].flatMap((i) => messages.slice(i * 2, i * 2 + 2))
  )
  assert.equal(result?.previousReport, undefined)
})

test("the previous report precedes the original run and remains bounded", () => {
  const result = select(
    [
      user("hi"),
      said("prefix" + "x".repeat(3000)),
      user(run),
      said("A"),
      user(run),
      said("B"),
      user("Approved"),
    ],
    ["hello", a, b, decision]
  )
  assert.equal(result?.previousReport, "x".repeat(3000))
})

test("ambiguous, missing or misaligned routine history is unavailable", () => {
  const messages = [user(run), said("Reply"), user("Approved")]
  assert.equal(select(messages, [b, decision]), null)
  assert.equal(select(messages, [a, a]), null)
  assert.equal(select(messages, [a]), null)
  assert.equal(select(messages, [a, b, decision]), null)
  assert.equal(select(messages, [a, decision], a, "wrong"), null)
  assert.equal(select(messages, [a, "approval_other_deny"]), null)
  assert.equal(select(messages, [a, "approval_unknown_deny"]), null)
  assert.equal(select(messages, [a, "continue_1_" + decision]), null)
})

// The runtime keeps the whole transcript and hands the next turn all of it,
// even when a turn sends the model only part of it
for (const sameText of [false, true])
  test(`late approval sees only its original run and preserves the transcript (same prompt: ${sameText})`, async () => {
    let ids: string[] = []
    let origin = ""
    const prompts: string[] = []
    const calls: string[] = []
    const model = new MockLanguageModelV4({
      doStream: async ({ prompt }) => {
        prompts.push(JSON.stringify(prompt))
        const tag = origin === a ? "result-A" : "result-B"
        const call = ids.at(-1) === a || ids.at(-1) === b
        return {
          stream: simulateReadableStream({
            chunks: [
              { type: "text-start", id: "t" },
              { type: "text-delta", id: "t", delta: call ? tag : "Reply" },
              { type: "text-end", id: "t" },
              ...(call
                ? [
                    {
                      type: "tool-call" as const,
                      toolName: "check",
                      toolCallId: tag,
                      input: JSON.stringify({ tag }),
                    },
                  ]
                : []),
              {
                type: "finish",
                finishReason: {
                  unified: call ? ("tool-calls" as const) : ("stop" as const),
                  raw: "stop",
                },
                usage: {
                  inputTokens: {
                    total: 1,
                    noCache: 1,
                    cacheRead: 0,
                    cacheWrite: 0,
                  },
                  outputTokens: { total: 1, text: 1, reasoning: 0 },
                },
              },
            ],
          }),
        }
      },
    })
    const storage = memoryTranscriptStorage()
    const agent = chat.agent({
      id: "routine-history-test",
      storage,
      tools: {
        check: tool({
          inputSchema: z.object({ tag: z.string() }),
          execute: async ({ tag }) => {
            calls.push(tag)
            return "tool-" + tag
          },
        }),
      },
      onTurnStart: ({ uiMessages }) => {
        ids = uiMessages.filter((m) => m.role === "user").map((m) => m.id)
        const current = ids.at(-1)!
        const approval = decisionApprovalId(current)
        origin = approval ? approvalOrigins.get(approval)! : current
      },
      run: async ({ messages, tools, signal, streamText }) => {
        assert.equal(
          messages.filter((m) => m.role === "user").length,
          ids.length
        )
        const history = origin.startsWith("routine_")
          ? select(messages, ids, origin)
          : { messages }
        if (!history) throw new Error("Routine history unavailable")
        return streamText({
          model,
          tools,
          messages: history.messages,
          abortSignal: signal,
        })
      },
    })
    const harness = mockChatAgent(agent, { chatId: "chat_routine" })
    try {
      const send = (id: string, text: string) =>
        harness.sendMessage({
          id,
          role: "user",
          parts: [{ type: "text", text }],
        })
      await send("m1", "Remember the blue folder")
      await send(a, run)
      await send(b, sameText ? run : run + " Run B")
      await send(decision, "Approved for A")
      await send("m3", "What did I ask you to remember?")
      const stored = storage.transcript("chat_routine")
      assert.deepEqual(
        stored?.entries
          .filter((e) => e.message.role === "user")
          .map((e) => e.id),
        ["m1", a, b, decision, "m3"]
      )
      assert.doesNotMatch(prompts[1], /blue folder/)
      assert.match(prompts[4], /blue folder/)
      assert.match(prompts[4], /tool-result-A/)
      assert.match(prompts[4], /tool-result-B/)
      assert.match(prompts[3], /Approved for A/)
      assert.match(prompts[3], /tool-result-A/)
      assert.doesNotMatch(prompts[3], /result-B|Run B|blue folder/)
      const missing = await send("approval_missing_deny", "Declined")
      assert.ok(missing.chunks.some((chunk) => chunk.type === "error"))
      assert.equal(prompts.length, 5)
      assert.deepEqual(calls, ["result-A", "result-B"])
    } finally {
      await harness.close()
    }
  })
