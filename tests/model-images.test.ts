import assert from "node:assert/strict"
import test from "node:test"
import type { ModelMessage } from "ai"

import { chatModel, currentTurn, withoutEarlierImages } from "../lib/model"

const image = {
  type: "image-data" as const,
  data: "AAAA",
  mediaType: "image/png",
}

test("only the current turn's images reach the model", () => {
  const prompt = [
    { role: "system" as const, content: "You are Quill" },
    {
      role: "user" as const,
      content: [{ type: "file" as const, data: "x", mediaType: "image/png" }],
    },
    {
      role: "tool" as const,
      content: [
        {
          type: "tool-result" as const,
          toolCallId: "1",
          toolName: "viewScreen",
          output: { type: "content" as const, value: [image] },
        },
      ],
    },
    {
      role: "user" as const,
      content: [{ type: "text" as const, text: "And now?" }],
    },
    {
      role: "tool" as const,
      content: [
        {
          type: "tool-result" as const,
          toolCallId: "2",
          toolName: "viewScreen",
          output: { type: "content" as const, value: [image] },
        },
      ],
    },
  ]
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const result = withoutEarlierImages(prompt as any) as any[]
  assert.equal(result[1].content[0].type, "text")
  assert.equal(result[2].content[0].output.value[0].type, "text")
  // The current turn keeps its screenshot
  assert.equal(result[4].content[0].output.value[0].type, "image-data")
  assert.deepEqual(
    currentTurn([
      { role: "user" },
      { role: "assistant" },
      { role: "user" },
      { role: "tool" },
    ]),
    [{ role: "user" }, { role: "tool" }]
  )
})

test("the vision gateway keeps the PDF and current screenshot but omits earlier images", async (t) => {
  const env = {
    NEON_AI_GATEWAY_BASE_URL: "https://gateway.example.test",
    NEON_AI_GATEWAY_TOKEN: "test-token",
  }
  for (const [name, value] of Object.entries(env)) {
    const original = process.env[name]
    process.env[name] = value
    t.after(() => {
      if (original === undefined) delete process.env[name]
      else process.env[name] = original
    })
  }
  let body = ""
  t.mock.method(
    globalThis,
    "fetch",
    async (_url: unknown, init: RequestInit) => {
      body = String(init.body)
      return new Response("", {
        headers: { "content-type": "text/event-stream" },
      })
    }
  )
  const file = (data: string, mediaType = "image/png") => ({
    type: "file" as const,
    mediaType,
    data: { type: "data" as const, data },
  })
  const screen = (id: string, data: string) => ({
    role: "tool" as const,
    content: [
      {
        type: "tool-result" as const,
        toolName: "viewScreen",
        toolCallId: id,
        output: { type: "content" as const, value: [file(data)] },
      },
    ],
  })
  const pdf = file("JVBERi0xLjc=", "application/pdf")
  const prompt = [
    { role: "user" as const, content: [file("b2xk"), pdf] },
    screen("before", "cGFzdA=="),
    {
      role: "user" as const,
      content: [{ type: "text" as const, text: "Check again" }],
    },
    screen("after", "bm93"),
  ] satisfies ModelMessage[]
  const { stream } = await chatModel(prompt).doStream({ prompt })
  await stream.cancel()
  assert.match(body, /JVBERi0xLjc=/)
  assert.match(body, /bm93/)
  assert.doesNotMatch(body, /b2xk|cGFzdA==/)
  assert.equal(body.match(/An image from earlier/g)?.length, 2)
})

test("PDF attachments and follow-up questions use a document-capable gateway model", () => {
  const document = {
    type: "file" as const,
    mediaType: "application/pdf",
    data: { type: "data" as const, data: "JVBERi0xLjc=" },
  }
  const messages = [
    { role: "user" as const, content: [document] },
    { role: "assistant" as const, content: "Here is the summary." },
    { role: "user" as const, content: "What does the second page say?" },
  ]
  assert.equal(
    chatModel(messages, { anthropic: false }).modelId,
    "gpt-5-6-luna"
  )
  assert.deepEqual(withoutEarlierImages(messages)[0].content, [document])
})
