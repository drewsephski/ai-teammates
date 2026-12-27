import assert from "node:assert/strict"
import test from "node:test"
import { setTimeout as delay } from "node:timers/promises"
import { Chat } from "@ai-sdk/react"
import { TriggerChatTransport } from "@trigger.dev/sdk/chat"
import { navigationChatTransport, requestChatStop } from "../lib/chat-transport"
import { observeBoundary, withHandoff } from "../lib/turn-handoff"
import type { ChatUIMessage } from "../lib/sandbox-tools"
import { ChatServer } from "./helpers/chat-server"

async function until(ready: () => boolean) {
  for (let i = 0; i < 120; i++) {
    if (ready()) return
    await delay(10)
  }
  assert.fail("Expected reader did not open")
}

for (const mode of ["settled", "rejected Stop", "older Stop"]) {
  test(
    "a single accepted Send survives " + mode,
    { timeout: 4500 },
    async (t) => {
      const server = new ChatServer()
      server.recordHeaders = true
      let settled = mode === "settled"
      const id = "recover-" + mode
      function mount(messages: ChatUIMessage[] = [], seq?: number) {
        const transport: TriggerChatTransport = new TriggerChatTransport({
          task: "chat",
          accessToken: () => "test",
          startSession: server.startSession,
          fetch: async (url, init, ctx) => {
            if (String(url).endsWith("/append")) {
              if (
                mode === "rejected Stop" &&
                JSON.parse(String(init?.body)).kind === "stop"
              )
                return new Response(null, { status: 503 })
            } else if (settled) {
              settled = false
              server.settled = true
              const first = await server.fetch(url, init, ctx)
              server.settled = false
              return first
            }
            return server.fetch(url, init, ctx)
          },
          onEvent: (event) => {
            if (event.type === "turn-completed")
              observeBoundary(transport, id, Number(event.sessionInEventId))
          },
        })
        t.after(() => transport.dispose())
        transport.setSession(id, {
          publicAccessToken: "local",
          isStreaming: true,
          activeInputSeq: seq,
        })
        const adapter = navigationChatTransport(transport)
        const chat = new Chat<ChatUIMessage>({
          id,
          transport: adapter,
          messages,
        })
        adapter.attachRecovery(
          async () => assert.fail("A real old boundary is available"),
          (fn) => {
            chat.messages = fn(chat.messages)
          }
        )
        return { chat, transport }
      }
      const { chat: original, transport } = mount()
      let chat = original
      if (mode !== "settled") {
        const first = chat.sendMessage({ text: "First" })
        await until(() => server.readers.size === 1)
        await chat.stop()
        const notice = await requestChatStop(transport, id, false)
        assert.equal(notice?.type, mode === "older Stop" ? undefined : "error")
        await first
      }
      const sent = chat.sendMessage({ text: "Next" })
      let done = sent
      if (mode === "older Stop") {
        await until(
          () => server.inputs.length === 3 && server.readers.size === 1
        )
        const messages = [chat.messages[0]]
        await chat.stop()
        await sent
        const fresh = mount([], 3)
        const snapshot = withHandoff(fresh.transport, id, {
          messages,
          setupStopped: true,
          stoppedInputSeq: 1,
          pendingInputSeq: undefined as number | undefined,
        })
        assert.equal(snapshot.pendingInputSeq, 3)
        assert.equal(snapshot.setupStopped, false)
        fresh.chat.messages = snapshot.messages
        chat = fresh.chat
        done = chat.resumeStream()
      }
      await until(() => server.readers.size === 1)
      if (mode !== "settled") {
        server.begin("OLD", "old")
        server.finish("OLD. Finished.", mode === "older Stop" ? 2 : 1)
      }
      server.begin("NEW", "new")
      server.finish("NEW. Finished.", server.inputs.length)
      await done
      assert.equal(chat.status, "ready")
      assert.doesNotMatch(JSON.stringify(chat.messages), /OLD/)
      assert.match(JSON.stringify(chat.messages), /NEW\. Finished\./)
      assert.equal(
        server.inputs.filter((x) => x.kind === "message").length,
        mode === "settled" ? 1 : 2
      )
      assert.equal(server.readers.size, 0)
    }
  )
}
