import "./helpers/avatar-motion"
import "./helpers/css.mjs"
import assert from "node:assert/strict"
import { afterEach, test } from "node:test"
import { cleanup, render } from "@testing-library/react"
import type { ChatUIMessage } from "../lib/sandbox-tools"

const { ChatMessageRow } = await import("../components/chat-message-row")
afterEach(cleanup)

const bot = { id: "scout", name: "Scout", avatar: "blob:bean:1" }
const props = {
  bots: [],
  identities: [bot],
  mentionBots: [],
  fallbackBotId: bot.id,
  seen: false,
  streaming: false,
  confirmApproval: () => {},
}

test("streaming skips unchanged history but updates a late receipt and the final copy action", () => {
  let reads = 0
  const user: ChatUIMessage = {
    id: "user",
    role: "user",
    get parts(): ChatUIMessage["parts"] {
      reads++
      return [{ type: "text", text: "Check this" }]
    },
  }
  const reply = (text: string): ChatUIMessage => ({
    id: "answer",
    role: "assistant",
    parts: [{ type: "text", text }],
  })
  const transcript = (
    answer: ChatUIMessage,
    seen: boolean,
    streaming: boolean
  ) => (
    <>
      <ChatMessageRow {...props} message={user} seen={seen} />
      <ChatMessageRow {...props} message={answer} streaming={streaming} />
    </>
  )
  const view = render(transcript(reply("Checking"), false, true))
  const initialReads = reads
  assert.ok(initialReads > 0)
  const answer = reply("Checked the figures")
  view.rerender(transcript(answer, false, true))
  assert.equal(reads, initialReads)
  assert.ok(view.getByText("Checked the figures"))
  assert.equal(view.queryByText("Seen"), null)
  assert.equal(view.queryByRole("button", { name: "Copy reply" }), null)

  view.rerender(transcript(answer, true, false))
  assert.ok(view.getByText("Seen"))
  assert.ok(view.getByRole("button", { name: "Copy reply" }))
})

test("an unchanged reply reacts to pending card, author and activity changes", () => {
  const question = { question: "Which?", options: ["A", "B"] }
  const message: ChatUIMessage = {
    id: "reply",
    role: "assistant",
    parts: [
      { type: "text", text: "Choose one" },
      {
        type: "tool-askUser",
        toolCallId: "choice",
        state: "output-available",
        input: question,
        output: question,
      },
    ],
  }
  const view = render(
    <ChatMessageRow
      {...props}
      message={message}
      activity={{
        messageId: message.id,
        botId: bot.id,
        sectionIndex: 0,
        state: "waiting",
      }}
      renderPrompt={(part, _, author) => (
        <span key={part.toolCallId}>{author?.name} asks</span>
      )}
    />
  )
  const avatar = () =>
    view.container
      .querySelector('[data-slot="chat-avatar"]')
      ?.getAttribute("data-state")
  assert.ok(view.getByText("Scout asks"))
  assert.equal(avatar(), "waiting")
  view.rerender(
    <ChatMessageRow
      {...props}
      message={message}
      identities={[{ ...bot, name: "Editor" }]}
    />
  )
  assert.equal(view.queryByText("Scout asks"), null)
  assert.ok(view.getByText("Editor"))
  assert.equal(avatar(), "idle")
})
