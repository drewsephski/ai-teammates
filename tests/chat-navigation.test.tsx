import "./helpers/dom"
import assert from "node:assert/strict"
import { afterEach, test } from "node:test"
import { StrictMode, useEffect, useMemo, useState } from "react"
import { useChat } from "@ai-sdk/react"
import { TriggerChatTransport } from "@trigger.dev/sdk/chat"
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  waitFor,
} from "@testing-library/react"
import { useChatSession } from "../hooks/use-chat-session"
import { useResumeChatStream } from "../hooks/use-resume-chat-stream"
import { useApprovalConfirmation } from "../hooks/use-approval-confirmation"
import {
  ComputerResumeProvider,
  useComputerResume,
  useComputerResumeConfirmation,
} from "../components/computer-resume-provider"
import {
  navigationChatTransport,
  requestChatStop,
  waitForChatWrites,
} from "../lib/chat-transport"
import { chatActivity } from "../lib/chat-activity"
import { seenMessageIds } from "../lib/chat-receipts"
import type { ChatUIMessage } from "../lib/sandbox-tools"
import { observeBoundary } from "../lib/turn-handoff"
import { ChatServer } from "./helpers/chat-server"

afterEach(cleanup)

const question: ChatUIMessage = {
  id: "question",
  role: "user",
  parts: [{ type: "text", text: "Research this" }],
}

function Conversation({
  transport,
  server,
  chatId = "research",
  setup = false,
  attempt = 0,
}: {
  transport: TriggerChatTransport
  server: ChatServer
  chatId?: string
  setup?: boolean
  attempt?: number
}) {
  const loaded = useChatSession({
    chatId,
    transport,
    loadTranscript: server.loadTranscript,
    attempt,
  })
  if (loaded.error) return <p>{loaded.error.message}</p>
  if (loaded.isLoading) return <p>Loading conversation</p>
  return (
    <Messages
      key={chatId}
      chatId={chatId}
      initialMessages={loaded.messages}
      server={server}
      setup={setup && !loaded.setupStopped}
      transport={transport}
    />
  )
}

function Messages({
  server,
  chatId,
  initialMessages,
  setup,
  transport,
}: {
  chatId: string
  initialMessages: ChatUIMessage[]
  server: ChatServer
  setup: boolean
  transport: TriggerChatTransport
}) {
  const [notice, setNotice] = useState<string>()
  const viewerTransport = useMemo(
    () => navigationChatTransport(transport),
    [transport]
  )
  const { messages, setMessages, status, resumeStream, sendMessage, stop } =
    useChat<ChatUIMessage>({
      id: chatId,
      messages: initialMessages,
      transport: viewerTransport,
      onError: (cause) => setNotice(cause.message),
    })
  useEffect(
    () =>
      viewerTransport.attachRecovery(
        () => server.loadTranscript(),
        setMessages
      ),
    [viewerTransport, server, setMessages]
  )
  useResumeChatStream({
    chatId,
    initialMessages,
    resumeStream,
    setup,
    transport,
  })
  const confirm = useApprovalConfirmation({
    chatId,
    transport,
    resumeStream,
    busy: status === "streaming" || status === "submitted",
    onMissingCursor: () => {},
  })
  useComputerResumeConfirmation(chatId, confirm)
  const activity = chatActivity(messages, status, {
    setup,
    botIds: ["scout"],
    fallbackBotId: "scout",
    seen: seenMessageIds(messages),
  })
  return (
    <>
      {notice && <p role="alert">{notice}</p>}
      <output aria-label="Progress">{activity.state}</output>
      <output aria-label="Reply">
        {messages
          .flatMap((message) => message.parts)
          .map((part) => (part.type === "text" ? part.text : ""))}
      </output>
      <button onClick={() => void sendMessage({ text: "Research this" })}>
        Send
      </button>
      <button onClick={() => confirm(7)}>Confirm action</button>
      <button onClick={() => confirm(8)}>Confirm second action</button>
      <button
        onClick={() => {
          void stop()
          void requestChatStop(
            transport,
            chatId,
            activity.state === "queued"
          ).then((result) => setNotice(result?.title))
        }}
      >
        Stop
      </button>
    </>
  )
}

test("an approval wakes a settled open chat and displays the confirmation without reload or resend", async () => {
  const server = new ChatServer()
  const transport = transportFor(server)
  try {
    const view = render(
      <StrictMode>
        <Conversation server={server} transport={transport} />
      </StrictMode>
    )
    await view.findByRole("button", { name: "Confirm action" })
    await waitFor(() => assert.equal(server.connections.length, 1))
    await act(async () => {
      server.begin("Email sent to Sam", "email-confirmed")
      fireEvent.click(view.getByRole("button", { name: "Confirm action" }))
    })
    await waitFor(() =>
      assert.match(
        view.getByLabelText("Reply").textContent ?? "",
        /Email sent to Sam/
      )
    )
    await act(async () => server.finish("Email sent to Sam. Finished."))
    await waitFor(() =>
      assert.equal(view.getByLabelText("Progress").textContent, "idle")
    )
    assert.equal(
      server.inputs.length,
      0,
      "viewing a confirmation must not resend a message or action"
    )
    assert.equal(server.connections.length, 2)
  } finally {
    transport.dispose()
  }
})

function ResumeFixtureButton() {
  const channel = useComputerResume()!
  return (
    <button
      onClick={() => channel.publish({ chatId: "research", inputSeq: 7 })}
    >
      Resume task
    </button>
  )
}

test("a desktop Resume attaches a settled chat to its server-started reply once", async () => {
  const server = new ChatServer()
  server.recordHeaders = true
  const transport = transportFor(server)
  try {
    const view = render(
      <StrictMode>
        <ComputerResumeProvider>
          <ResumeFixtureButton />
          <Conversation server={server} transport={transport} />
        </ComputerResumeProvider>
      </StrictMode>
    )
    await view.findByRole("button", { name: "Confirm action" })
    await waitFor(() => assert.equal(server.connections.length, 1))
    await act(async () => {
      server.turnComplete(6)
      server.begin("Synthetic task resumed", "resumed-answer")
      fireEvent.click(view.getByRole("button", { name: "Resume task" }))
      fireEvent.click(view.getByRole("button", { name: "Resume task" }))
    })
    await waitFor(() =>
      assert.match(
        view.getByLabelText("Reply").textContent ?? "",
        /Synthetic task resumed/
      )
    )
    await act(async () => server.finish("Synthetic task resumed. Finished.", 7))
    await waitFor(() =>
      assert.equal(view.getByLabelText("Progress").textContent, "idle")
    )
    assert.equal(server.inputs.length, 0)
    assert.equal(server.connections.length, 2)
    assert.equal(server.connections.at(-1)?.chatId, "research")
  } finally {
    transport.dispose()
  }
})

test("decisions made while a confirmation streams are queued without losing either reply", async () => {
  const server = new ChatServer()
  const transport = transportFor(server)
  try {
    const view = render(<Conversation server={server} transport={transport} />)
    await view.findByRole("button", { name: "Confirm action" })
    await waitFor(() => assert.equal(server.connections.length, 1))
    await act(async () => {
      server.begin("First action confirmed", "first-confirmation")
      fireEvent.click(view.getByRole("button", { name: "Confirm action" }))
    })
    await waitFor(() =>
      assert.match(
        view.getByLabelText("Reply").textContent ?? "",
        /First action confirmed/
      )
    )
    await act(async () => {
      fireEvent.click(
        view.getByRole("button", { name: "Confirm second action" })
      )
      // A repeated receipt must not subscribe twice.
      fireEvent.click(
        view.getByRole("button", { name: "Confirm second action" })
      )
      server.finish("First action confirmed. Finished.")
      server.begin("Second action declined", "second-confirmation")
    })
    await waitFor(() =>
      assert.match(
        view.getByLabelText("Reply").textContent ?? "",
        /Second action declined/
      )
    )
    await act(async () => server.finish("Second action declined. Finished."))
    await waitFor(() =>
      assert.equal(view.getByLabelText("Progress").textContent, "idle")
    )
    assert.match(
      view.getByLabelText("Reply").textContent ?? "",
      /First action confirmed/
    )
    assert.equal(server.inputs.length, 0)
    assert.equal(server.connections.length, 3)
  } finally {
    transport.dispose()
  }
})

test("a combined confirmation settles all consumed decisions, including late HTTP receipts", async () => {
  let finish!: () => void
  let subscriptions = 0
  const transport = {
    getSession: () => ({ publicAccessToken: "test-token" }),
    setSession: () => {},
  } as unknown as TriggerChatTransport
  const resumeStream = () => {
    subscriptions++
    return new Promise<void>((resolve) => {
      finish = resolve
    })
  }
  const view = renderHook(
    ({ completedInputSeq }: { completedInputSeq?: number }) =>
      useApprovalConfirmation({
        chatId: "chat",
        transport,
        resumeStream,
        busy: false,
        completedInputSeq,
        onMissingCursor: () => {},
      }),
    { initialProps: {} }
  )
  await act(async () => {
    view.result.current(7)
    view.result.current(8)
  })
  await waitFor(() => assert.equal(subscriptions, 1))
  await act(async () => {
    view.rerender({ completedInputSeq: 8 })
  })
  await act(async () => {
    finish()
    view.result.current(8)
  })
  assert.equal(
    subscriptions,
    1,
    "no empty stream after the agent consumed both decisions"
  )
})

function transportFor(server: ChatServer) {
  const transport: TriggerChatTransport = new TriggerChatTransport({
    onEvent: (event) => {
      if (
        event.type === "turn-completed" &&
        event.sessionInEventId !== undefined
      )
        observeBoundary(transport, event.chatId, Number(event.sessionInEventId))
    },
    task: "chat",
    accessToken: () => "test-token",
    startSession: server.startSession,
    fetch: server.fetch,
  })
  return transport
}

for (const setup of [false, true]) {
  test(`returning to a ${setup ? "setup" : "regular"} conversation restores reply and live progress in Strict Mode`, async () => {
    const server = new ChatServer()
    server.messages = [question]
    server.begin()
    const transport = transportFor(server)
    try {
      const view = render(
        <StrictMode>
          <Conversation server={server} transport={transport} setup={setup} />
        </StrictMode>
      )
      await waitFor(() =>
        assert.match(
          view.getByLabelText("Reply").textContent ?? "",
          /Still researching/
        )
      )
      assert.equal(view.getByLabelText("Progress").textContent, "responding")
      assert.equal(server.connections.length, 1)
      await act(async () => server.finish())
      await waitFor(() =>
        assert.equal(view.getByLabelText("Progress").textContent, "idle")
      )
      assert.match(view.getByLabelText("Reply").textContent ?? "", /Finished/)
      assert.equal(server.inputs.length, 0)
    } finally {
      transport.dispose()
    }
  })
}

test("returning before the worker starts waits past the greeting for the queued prompt", async () => {
  const server = new ChatServer()
  server.recordHeaders = true
  server.settled = false
  server.loadTranscript = async () => ({
    messages: [question],
    cursors: { lastOutEventId: undefined },
    pendingInputSeq: 1,
  })
  const transport = transportFor(server)
  try {
    const view = render(
      <Conversation server={server} transport={transport} setup />
    )
    await waitFor(() => assert.equal(server.readers.size, 1))
    assert.equal(view.getByLabelText("Reply").textContent, "Research this")
    assert.equal(view.getByLabelText("Progress").textContent, "queued")
    assert.equal(transport.getSession("research")?.activeInputSeq, 1)
    await act(async () => {
      server.begin("Greeting", "greeting")
      server.finish("Greeting. Finished.", 0)
    })
    await act(async () => {
      server.begin("Answer")
      server.finish("Answer. Finished.", 1)
    })
    await waitFor(() =>
      assert.match(
        view.getByLabelText("Reply").textContent ?? "",
        /Answer. Finished/
      )
    )
    assert.equal(server.inputs.length, 0)
  } finally {
    transport.dispose()
  }
})

test("a saved greeting and pending prompt resubscribe after an unexpected EOF", async () => {
  const server = new ChatServer()
  server.recordHeaders = true
  server.begin("Greeting", "greeting")
  server.finish("Greeting. Finished.", 0)
  server.settled = false
  const cursor = String(server.records.length - 1)
  server.loadTranscript = async () => ({
    messages: [server.messages[0], question],
    cursors: { lastOutEventId: cursor },
    pendingInputSeq: 1,
  })
  const transport = transportFor(server)
  try {
    const view = render(
      <StrictMode>
        <Conversation server={server} transport={transport} setup />
      </StrictMode>
    )
    await waitFor(() => assert.equal(server.readers.size, 1))
    await act(async () => {
      for (const reader of server.readers) reader.close()
      server.readers.clear()
    })
    await waitFor(() => assert.equal(server.connections.length, 2), {
      timeout: 2500,
    })
    assert.equal(server.connections[1].cursor, server.savedCursor)
    assert.equal(server.readers.size, 1)
    assert.equal(transport.getSession("research")?.activeInputSeq, 1)
    await act(async () => {
      server.begin("Answer")
      server.finish("Answer. Finished.", 1)
    })
    await waitFor(() =>
      assert.equal(
        view.getByLabelText("Reply").textContent,
        "Greeting. Finished.Research thisAnswer. Finished."
      )
    )
    await waitFor(() => assert.equal(server.readers.size, 0))
    assert.equal(server.inputs.length, 0)
  } finally {
    transport.dispose()
  }
})

test("Stop then reopen keeps the queued prompt visible without restarting setup", async () => {
  const server = new ChatServer()
  server.settled = false
  server.loadTranscript = async () => ({
    messages: [question],
    cursors: { lastOutEventId: undefined },
    ...(server.inputs.some((input) => input.kind === "stop")
      ? { setupStopped: true }
      : { pendingInputSeq: 1 }),
  })
  const transport = transportFor(server)
  try {
    const screen = <Conversation server={server} transport={transport} setup />
    const view = render(screen)
    await waitFor(() => assert.equal(server.readers.size, 1))
    await act(async () =>
      fireEvent.click(view.getByRole("button", { name: "Stop" }))
    )
    await waitFor(() => assert.equal(server.readers.size, 0))
    assert.equal(view.getByRole("alert").textContent, "Stop requested")
    view.unmount()
    const reopened = render(screen)
    await waitFor(() =>
      assert.equal(
        reopened.getByLabelText("Reply").textContent,
        "Research this"
      )
    )
    await act(async () => new Promise((resolve) => setTimeout(resolve, 10)))
    assert.equal(reopened.getByLabelText("Progress").textContent, "idle")
    assert.equal(server.connections.length, 1)
    assert.equal(server.readers.size, 0)
    assert.deepEqual(
      server.inputs.map((input) => input.kind),
      ["stop"]
    )
  } finally {
    transport.dispose()
  }
})

test("navigation after Send disconnects the viewer without sending Stop, then replays the unfinished reply", async () => {
  const server = new ChatServer()
  const first = transportFor(server)
  const second = transportFor(server)
  try {
    const view = render(<Conversation server={server} transport={first} />)
    await waitFor(() => view.getByRole("button", { name: "Send" }))
    await waitFor(() => assert.equal(server.connections.length, 1))
    await act(async () =>
      fireEvent.click(view.getByRole("button", { name: "Send" }))
    )
    await waitFor(() => assert.equal(server.inputs.length, 1))
    await act(async () => server.begin())
    await waitFor(() =>
      assert.match(
        view.getByLabelText("Reply").textContent ?? "",
        /Still researching/
      )
    )
    await act(async () => view.unmount())
    await waitFor(() => assert.equal(server.readers.size, 0))
    assert.deepEqual(
      server.inputs.map((input) => input.kind),
      ["message"]
    )
    const returned = render(
      <StrictMode>
        <Conversation server={server} transport={second} />
      </StrictMode>
    )
    await waitFor(() =>
      assert.equal(
        returned.getByLabelText("Progress").textContent,
        "responding"
      )
    )
    await act(async () => server.finish())
    await waitFor(() =>
      assert.match(
        returned.getByLabelText("Reply").textContent ?? "",
        /Finished/
      )
    )
    await waitFor(() =>
      assert.equal(returned.getByLabelText("Progress").textContent, "idle")
    )
    assert.equal(server.inputs.length, 1)
  } finally {
    first.dispose()
    second.dispose()
  }
})

test("a reused transport rewinds to the transcript cursor instead of skipping the partial answer", async () => {
  const server = new ChatServer()
  server.messages = [question]
  server.savedCursor = "1"
  server.write({ type: "trigger:turn-complete" })
  server.begin()
  const transport = transportFor(server)
  transport.setSession("research", {
    publicAccessToken: "test-token",
    lastEventId: "4",
    isStreaming: false,
  })
  try {
    const view = render(<Conversation server={server} transport={transport} />)
    await waitFor(() =>
      assert.equal(view.getByLabelText("Progress").textContent, "responding")
    )
    assert.equal(server.connections[0].cursor, "1")
    assert.match(
      view.getByLabelText("Reply").textContent ?? "",
      /Still researching/
    )
  } finally {
    transport.dispose()
  }
})

test("a response finished while away loads once and stays idle", async () => {
  const server = new ChatServer()
  server.messages = [question]
  server.begin()
  server.finish()
  const transport = transportFor(server)
  try {
    const view = render(<Conversation server={server} transport={transport} />)
    await waitFor(() =>
      assert.match(view.getByLabelText("Reply").textContent ?? "", /Finished/)
    )
    await waitFor(() => assert.equal(server.connections.length, 1))
    assert.equal(view.getByLabelText("Progress").textContent, "idle")
    assert.equal(
      view.getByLabelText("Reply").textContent?.split("Still researching")
        .length,
      2
    )
    assert.equal(server.readers.size, 0)
    assert.equal(server.inputs.length, 0)
  } finally {
    transport.dispose()
  }
})

test("Stop reports an SDK-resolved false without resending or claiming cancellation", async () => {
  const server = new ChatServer()
  server.settled = false
  const fetch = server.fetch
  let appends = 0
  server.fetch = async (...args) => {
    if (String(args[0]).endsWith("/append")) {
      appends++
      return new Response(null, { status: 400 })
    }
    return fetch(...args)
  }
  const transport = transportFor(server)
  try {
    const view = render(
      <Conversation server={server} transport={transport} setup />
    )
    await waitFor(() => assert.equal(server.readers.size, 1))
    await act(async () =>
      fireEvent.click(view.getByRole("button", { name: "Stop" }))
    )
    assert.equal(
      (await view.findByRole("alert")).textContent,
      "Couldn't send Stop"
    )
    assert.equal(appends, 1)
    assert.equal(server.inputs.length, 0)
  } finally {
    transport.dispose()
  }
})

test("Stop rejection warns that the bot may still reply, and a normal acknowledgement stays quiet", async () => {
  const failure = await requestChatStop(
    {
      stopGeneration: async () => {
        throw new Error("offline")
      },
    },
    "chat",
    false
  )
  assert.equal(failure?.type, "error")
  assert.match(failure?.description ?? "", /may still reply/)
  const accepted = { stopGeneration: async () => true }
  assert.equal(await requestChatStop(accepted, "chat", false), undefined)
  const queued = await requestChatStop(accepted, "chat", true)
  assert.equal(queued?.type, "info")
  assert.match(queued?.description ?? "", /may still reply/)
})

test("explicit Stop still sends the backend stop command", async () => {
  const server = new ChatServer()
  server.messages = [question]
  server.begin()
  const transport = transportFor(server)
  try {
    const view = render(<Conversation server={server} transport={transport} />)
    await waitFor(() =>
      assert.equal(view.getByLabelText("Progress").textContent, "responding")
    )
    await act(async () =>
      fireEvent.click(view.getByRole("button", { name: "Stop" }))
    )
    await waitFor(() =>
      assert.deepEqual(
        server.inputs.map((input) => input.kind),
        ["stop"]
      )
    )
    assert.equal(view.getByLabelText("Progress").textContent, "idle")
  } finally {
    transport.dispose()
  }
})

test("A to B to A after Send restores one queued submission and exactly one reader", async () => {
  const server = new ChatServer()
  server.recordHeaders = true
  const transport = transportFor(server)
  const other = new ChatServer()
  const otherTransport = transportFor(other)
  const load = server.loadTranscript
  server.loadTranscript = async () => ({
    ...(await load()),
    ...(server.inputs.length && { pendingInputSeq: 1 }),
  })
  try {
    const chat = (
      <StrictMode>
        <Conversation server={server} transport={transport} />
      </StrictMode>
    )
    const view = render(chat)
    await waitFor(() => assert.equal(server.connections.length, 1))
    await act(async () =>
      fireEvent.click(view.getByRole("button", { name: "Send" }))
    )
    await waitFor(() => assert.equal(server.readers.size, 1))
    await act(async () =>
      view.rerender(
        <StrictMode>
          <Conversation
            chatId="other"
            server={other}
            transport={otherTransport}
          />
        </StrictMode>
      )
    )
    await waitFor(() => assert.equal(other.connections.length, 1))
    assert.equal(server.readers.size, 0)
    await act(async () => view.rerender(chat))
    await waitFor(() => assert.equal(server.readers.size, 1))
    assert.equal(other.readers.size, 0)
    assert.equal(server.connections.length, 3)
    assert.equal(view.getByLabelText("Reply").textContent, "Research this")
    await act(async () => {
      server.turnComplete(0)
      server.begin("Answer")
      server.finish("Answer. Finished.", 1)
    })
    await waitFor(() =>
      assert.equal(
        view.getByLabelText("Reply").textContent,
        "Research thisAnswer. Finished."
      )
    )
    await waitFor(() => assert.equal(server.readers.size, 0))
    assert.deepEqual(
      server.inputs.map((input) => input.kind),
      ["message"]
    )
  } finally {
    transport.dispose()
    otherTransport.dispose()
  }
})

test("rapid A to B to A navigation reattaches without duplicating subscriptions", async () => {
  const server = new ChatServer()
  server.messages = [question]
  server.begin()
  const transport = transportFor(server)
  try {
    const view = render(<Conversation server={server} transport={transport} />)
    await waitFor(() =>
      assert.equal(view.getByLabelText("Progress").textContent, "responding")
    )
    await act(async () =>
      view.rerender(
        <Conversation chatId="other" server={server} transport={transport} />
      )
    )
    await act(async () =>
      view.rerender(<Conversation server={server} transport={transport} />)
    )
    await waitFor(() =>
      assert.equal(view.getByLabelText("Progress").textContent, "responding")
    )
    assert.equal(server.connections.at(-1)?.chatId, "research")
    await waitFor(() => assert.equal(server.readers.size, 1))
    assert.equal(server.inputs.length, 0)
    await act(async () => server.finish())
    await waitFor(() =>
      assert.equal(view.getByLabelText("Progress").textContent, "idle")
    )
  } finally {
    transport.dispose()
  }
})

test("a transcript from a page left during loading cannot overwrite the current chat", async () => {
  const server = new ChatServer()
  let resolveOld!: (value: { messages: ChatUIMessage[] }) => void
  const oldTranscript = new Promise<{ messages: ChatUIMessage[] }>(
    (resolve) => {
      resolveOld = resolve
    }
  )
  let loads = 0
  server.loadTranscript = async () => {
    loads++
    if (loads === 1)
      return {
        ...(await oldTranscript),
        cursors: { lastOutEventId: undefined },
      }
    return { messages: [question], cursors: { lastOutEventId: undefined } }
  }
  const transport = transportFor(server)
  try {
    const view = render(
      <Conversation chatId="old" server={server} transport={transport} />
    )
    await waitFor(() => assert.equal(loads, 1))
    await act(async () =>
      view.rerender(<Conversation server={server} transport={transport} />)
    )
    await waitFor(() =>
      assert.equal(view.getByLabelText("Reply").textContent, "Research this")
    )
    await act(async () => resolveOld({ messages: [] }))
    assert.equal(view.getByLabelText("Reply").textContent, "Research this")
    assert.equal(server.connections.at(-1)?.chatId, "research")
  } finally {
    transport.dispose()
  }
})

test("an empty group stays idle until the first send", async () => {
  const server = new ChatServer()
  server.settled = false
  server.loadTranscript = async () => ({
    messages: [],
    cursors: { lastOutEventId: undefined },
    emptyGroup: true,
  })
  const transport = transportFor(server)
  try {
    const view = render(
      <Conversation
        chatId="initially-empty"
        server={server}
        transport={transport}
      />
    )
    const send = await view.findByRole("button", { name: "Send" })
    await act(
      async () => new Promise<void>((resolve) => setTimeout(resolve, 0))
    )
    assert.equal(server.connections.length, 0)
    assert.equal(server.inputs.length, 0)
    await act(async () => fireEvent.click(send))
    await waitFor(() => assert.equal(server.inputs.length, 1))
    await act(async () => server.begin())
    await waitFor(() =>
      assert.match(
        view.getByLabelText("Reply").textContent ?? "",
        /Still researching/
      )
    )
    await act(async () => server.finish())
    await waitFor(() =>
      assert.equal(view.getByLabelText("Progress").textContent, "idle")
    )
  } finally {
    transport.dispose()
  }
})

test("a saved setup card skips the empty stream until its connection wakes the chat", async () => {
  const server = new ChatServer()
  server.settled = false
  const transport = transportFor(server)
  const loadTranscript = async () => ({
    messages: [question],
    waitingForConnection: true,
  })
  const chatId = "chat_quick_test"
  try {
    const view = renderHook(() =>
      useChatSession({ chatId, transport, loadTranscript, attempt: 0 })
    )
    await waitFor(() => assert.equal(view.result.current.isLoading, false))
    assert.equal(transport.getSession(chatId)?.isStreaming, false)
    const stream = await transport.reconnectToStream({ chatId })
    assert.equal(stream, null)
    assert.equal(server.connections.length, 0)
    const { resumeAfterWake } = await import("../hooks/app-connection-channel")
    let resumed = false
    resumeAfterWake({
      inputSeq: 0,
      chatId,
      transport,
      resume: () => {
        resumed = true
      },
      fallback: () => assert.fail(),
    })
    assert.equal(resumed, true)
    assert.equal(transport.getSession(chatId)?.isStreaming, true)
    assert.equal(transport.getSession(chatId)?.activeInputSeq, 0)
  } finally {
    transport.dispose()
  }
})

for (const delayed of [false, true])
  for (const fresh of [false, true]) {
    for (const accepted of [false, true]) {
      test(`A→B→A during Send, delayed cleanup=${delayed}, accepted=${accepted}, fresh transport=${fresh}, keeps one reply`, async () => {
        const server = new ChatServer()
        server.recordHeaders = true
        const load = server.loadTranscript
        server.loadTranscript = async () => ({
          ...(await load()),
          ...(server.inputs.length && { pendingInputSeq: 1 }),
        })
        const blocked = Promise.withResolvers<void>()
        const release = Promise.withResolvers<void>()
        const fetch = server.fetch
        let first = true
        server.fetch = async (...args) => {
          if (!String(args[0]).endsWith("/append")) {
            if (delayed && first && server.inputs.length) {
              first = false
              const signal = args[1]?.signal
              if (!signal?.aborted)
                await new Promise<void>((resolve) =>
                  signal?.addEventListener("abort", () => resolve(), {
                    once: true,
                  })
                )
              await new Promise((resolve) => setTimeout(resolve, 110))
              throw new DOMException("cancelled", "AbortError")
            }
            return fetch(...args)
          }
          const response = accepted ? await fetch(...args) : undefined
          blocked.resolve()
          await release.promise
          return response ?? fetch(...args)
        }
        const transport = transportFor(server)
        const reopened = fresh ? transportFor(server) : transport
        const other = new ChatServer()
        const second = transportFor(other)
        try {
          const view = render(
            <Conversation server={server} transport={transport} />
          )
          await waitFor(() => assert.equal(server.connections.length, 1))
          await act(async () => {
            fireEvent.click(view.getByRole("button", { name: "Send" }))
            await blocked.promise
          })
          view.rerender(
            <Conversation chatId="other" server={other} transport={second} />
          )
          await waitFor(() => assert.equal(other.connections.length, 1))
          view.rerender(<Conversation server={server} transport={reopened} />)
          await act(async () => {})
          assert.ok(view.getByText("Loading conversation"))
          assert.equal(server.inputs.length, accepted ? 1 : 0)
          await act(async () => release.resolve())
          await waitFor(() =>
            assert.equal(
              view.getByLabelText("Reply").textContent,
              "Research this"
            )
          )
          await waitFor(() => assert.equal(server.readers.size, 1))
          assert.equal(reopened.getSession("research")?.activeInputSeq, 1)
          await act(async () => {
            server.turnComplete(0)
            server.begin("Answer")
            server.finish("Answer. Finished.", 1)
          })
          await waitFor(() =>
            assert.equal(
              view.getByLabelText("Reply").textContent,
              "Research thisAnswer. Finished."
            )
          )
          await waitFor(() => assert.equal(server.readers.size, 0))
          assert.deepEqual(
            server.inputs.map((i) => i.kind),
            ["message"]
          )
        } finally {
          release.resolve()
          transport.dispose()
          if (fresh) reopened.dispose()
          second.dispose()
        }
      })
    }
  }

test("a delayed Stop acknowledgement cannot close a newer Send", async () => {
  const server = new ChatServer()
  server.recordHeaders = true
  server.settled = false
  const stopped = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const fetch = server.fetch
  server.fetch = async (...args) => {
    const response = await fetch(...args)
    if (
      String(args[0]).endsWith("/append") &&
      server.inputs.at(-1)?.kind === "stop"
    ) {
      stopped.resolve()
      await release.promise
    }
    return response
  }
  const transport = transportFor(server)
  try {
    const view = render(
      <Conversation server={server} transport={transport} setup />
    )
    await waitFor(() => assert.equal(server.readers.size, 1))
    await act(async () => {
      fireEvent.click(view.getByRole("button", { name: "Stop" }))
      await stopped.promise
    })
    await act(async () =>
      fireEvent.click(view.getByRole("button", { name: "Send" }))
    )
    await waitFor(() =>
      assert.equal(view.getByLabelText("Reply").textContent, "Research this")
    )
    await act(async () => release.resolve())
    await waitFor(() => assert.equal(server.readers.size, 1))
    assert.equal(transport.getSession("research")?.isStreaming, true)
    assert.equal(transport.getSession("research")?.activeInputSeq, 2)
    await act(async () => {
      server.turnComplete(0)
      server.begin("New")
      server.finish("New. Finished.", 2)
    })
    await waitFor(() =>
      assert.equal(
        view.getByLabelText("Reply").textContent,
        "Research thisNew. Finished."
      )
    )
    assert.deepEqual(
      server.inputs.map((i) => i.kind),
      ["stop", "message"]
    )
  } finally {
    release.resolve()
    transport.dispose()
  }
})

test("a stalled Stop bounds reopen time without releasing later writes early", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] })
  const release = Promise.withResolvers<boolean>()
  const chatId = "slow"
  const first = requestChatStop(
    { stopGeneration: () => release.promise },
    chatId,
    true
  )
  const blocked = assert.rejects(waitForChatWrites(chatId), /Still waiting/)
  t.mock.timers.tick(15000)
  await blocked
  let sent = false
  const queued = requestChatStop(
    {
      stopGeneration: async () => {
        sent = true
        return true
      },
    },
    chatId,
    false
  )
  await Promise.resolve()
  assert.equal(sent, false)
  release.resolve(false)
  await Promise.all([first, queued])
  assert.equal(sent, true)
  await waitForChatWrites(chatId)
})

for (const scenario of [
  "saved",
  "late old output",
  "receipt",
  "failed",
  "away",
  "stale",
  "offline",
]) {
  test("Stop then Send, " + scenario, async () => {
    const server = new ChatServer()
    server.recordHeaders = true
    server.settled = false
    // Reuse the SDK transport but isolate the two durable sessions.
    // ChatServer serves one record log regardless of the requested URL.
    const other = new ChatServer()
    const fetch = server.fetch
    server.fetch = (...args) =>
      String(args[0]).includes("/sessions/other/")
        ? other.fetch(...args)
        : fetch(...args)
    const transport = transportFor(server)
    const saved = server.loadTranscript
    const waiting = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    let reads = 0
    server.loadTranscript = async () => {
      const transcript = await saved()
      if (!server.inputs.length) return transcript
      reads++
      waiting.resolve()
      if (scenario === "away") await release.promise
      if (scenario === "offline") throw new Error("offline")
      const cursors = { lastOutEventId: server.savedCursor, lastInEventId: "2" }
      if (scenario === "receipt" || scenario === "failed") {
        const prompt = transcript.messages[0]
        const response: ChatUIMessage = {
          role: "assistant",
          id: "reply",
          parts:
            scenario === "receipt"
              ? [
                  {
                    type: "data-messageSeen",
                    data: {
                      messageId: prompt.id,
                      seenAt: new Date().toISOString(),
                    },
                  },
                ]
              : [
                  { type: "text", text: "Partial" },
                  {
                    type: "data-turnUsage",
                    data: {
                      failed: true,
                      spent: 1,
                      credited: 0,
                      chatgpt: true,
                    },
                  },
                ],
        }
        return { messages: [prompt, response], cursors }
      }
      if (scenario === "stale" || reads === 1) {
        if (reads === 1)
          return { ...transcript, cursors: { ...cursors, lastInEventId: "0" } }
        if (reads === 2)
          return { ...transcript, cursors: { ...cursors, lastOutEventId: "0" } }
        if (reads === 3)
          return {
            ...transcript,
            messages: [question, ...transcript.messages.slice(1)],
            cursors,
          }
        return {
          ...transcript,
          messages: [...transcript.messages, question],
          cursors,
        }
      }
      return { ...transcript, cursors }
    }
    try {
      const view = render(
        <Conversation server={server} transport={transport} setup />
      )
      await waitFor(() => assert.equal(server.readers.size, 1))
      await act(async () => fireEvent.click(view.getByText("Stop")))
      await waitFor(() => assert.equal(server.readers.size, 0))
      await act(async () => fireEvent.click(view.getByText("Send")))
      await waitFor(() => assert.equal(server.readers.size, 1))
      if (scenario === "late old output") {
        await act(async () => server.begin("Old output", "old"))
        assert.equal(view.getByLabelText("Reply").textContent, "Research this")
        await act(async () => server.finish("Old output. Finished.", 0))
      }
      await act(async () => {
        server.begin("New")
        server.finish("New. Finished.", 2)
      })
      if (scenario === "away") {
        await waiting.promise
        view.rerender(
          <Conversation server={other} chatId="other" transport={transport} />
        )
        await waitFor(() => assert.equal(other.connections.length, 1))
        assert.ok(server.connections.every((c) => c.chatId === "research"))
        await act(async () => release.resolve())
        await waitFor(() =>
          assert.equal(view.getByLabelText("Reply").textContent, "")
        )
        assert.equal(reads, 1)
      } else if (["receipt", "failed", "stale", "offline"].includes(scenario)) {
        await waitFor(
          () =>
            assert.match(
              view.getByRole("alert").textContent ?? "",
              /Reopen the chat/
            ),
          { timeout: 4000 }
        )
        assert.equal(view.getByLabelText("Reply").textContent, "Research this")
        assert.equal(reads, ["receipt", "failed"].includes(scenario) ? 1 : 4)
      } else {
        await waitFor(() =>
          assert.equal(
            view.getByLabelText("Reply").textContent,
            "Research thisNew. Finished."
          )
        )
        assert.equal(reads, scenario === "saved" ? 2 : 0)
      }
      assert.deepEqual(
        server.inputs.map((i) => i.kind),
        ["stop", "message"]
      )
    } finally {
      release.resolve()
      transport.dispose()
    }
  })
}

test("reconnect abandons stale retries on Stop, abort, token, cursor, sequence and newer owner", async (t) => {
  for (const change of [
    "Stop",
    "abort",
    "token",
    "cursor",
    "seq",
    "resume",
    "send",
    "idle",
  ]) {
    const server = new ChatServer()
    const transport = transportFor(server)
    const session = {
      publicAccessToken: "token",
      isStreaming: true,
      activeInputSeq: 1,
    }
    transport.setSession("a", session)
    const adapter = navigationChatTransport(transport)
    const blocked = t.mock.method(
      transport,
      "reconnectToStream",
      async () => null
    )
    const abort = new AbortController()
    const trying = adapter.reconnectToStream({
      chatId: "a",
      abortSignal: abort.signal,
    })
    await Promise.resolve()
    if (change === "Stop") await requestChatStop(transport, "a", true)
    if (change === "abort") abort.abort()
    if (change === "token")
      transport.setSession("a", { ...session, publicAccessToken: "other" })
    if (change === "cursor")
      transport.setSession("a", { ...session, lastEventId: "4" })
    if (change === "seq")
      transport.setSession("a", { ...session, activeInputSeq: 2 })
    if (change === "idle")
      transport.setSession("a", { ...session, isStreaming: false })
    if (change === "resume") {
      const second = new AbortController()
      const next = adapter.reconnectToStream({
        chatId: "a",
        abortSignal: second.signal,
      })
      second.abort()
      assert.equal(await next, null)
    }
    if (change === "send") {
      const stream = await adapter.sendMessages({
        chatId: "a",
        trigger: "submit-message",
        messageId: undefined,
        messages: [question],
        abortSignal: undefined,
      })
      await stream.cancel()
    }
    assert.equal(await trying, null)
    assert.equal(blocked.mock.callCount(), change === "resume" ? 2 : 1, change)
    transport.dispose()
  }
})

test("an active reader that never frees surfaces a bounded failure instead of silent idle", async (t) => {
  const server = new ChatServer()
  const transport = transportFor(server)
  const blocked = t.mock.method(
    transport,
    "reconnectToStream",
    async () => null
  )
  const load = server.loadTranscript
  server.loadTranscript = async () => ({
    ...(await load()),
    pendingInputSeq: 1,
  })
  const view = render(
    <Conversation server={server} transport={transport} setup />
  )
  try {
    await waitFor(
      () =>
        assert.match(
          view.getByRole("alert").textContent ?? "",
          /Reopen the chat/
        ),
      { timeout: 3000 }
    )
    assert.equal(blocked.mock.callCount(), 6)
    assert.equal(server.inputs.length, 0)
  } finally {
    transport.dispose()
  }
})

test("a reconnect resolving after Stop drops the obsolete reader without another input", async (t) => {
  const server = new ChatServer()
  const transport = transportFor(server)
  transport.setSession("a", {
    publicAccessToken: "t",
    activeInputSeq: 1,
    isStreaming: true,
  })
  const late = Promise.withResolvers<void>()
  const opened = Promise.withResolvers<void>()
  let cancelled = 0
  t.mock.method(transport, "reconnectToStream", async () => {
    opened.resolve()
    await late.promise
    return new ReadableStream({
      cancel() {
        cancelled++
      },
    })
  })
  const waiting = navigationChatTransport(transport).reconnectToStream({
    chatId: "a",
  })
  await opened.promise
  await requestChatStop(transport, "a", true)
  late.resolve()
  assert.equal(await waiting, null)
  assert.equal(cancelled, 1)
  assert.deepEqual(
    server.inputs.map((i) => i.kind),
    ["stop"]
  )
  transport.dispose()
})

test("an acknowledged established prompt survives remount, stale stores and a premature settled EOF", async () => {
  const server = new ChatServer()
  const original = transportFor(server)
  const fresh = transportFor(server)
  const prior: ChatUIMessage = {
    id: "history",
    role: "assistant",
    parts: [{ type: "text", text: "Prior" }],
  }
  server.messages = [prior]
  server.recordHeaders = true
  server.loadTranscript = async () => ({
    messages: [prior],
    cursors: { lastInEventId: "0", lastOutEventId: "0" },
  })
  try {
    const id = "established"
    const view = render(
      <Conversation server={server} transport={original} chatId={id} />
    )
    await waitFor(() => assert.equal(server.connections.length, 1))
    await act(async () => fireEvent.click(view.getByText("Send")))
    await waitFor(() => assert.equal(server.readers.size, 1))
    view.unmount()
    server.settled = true
    const back = render(
      <Conversation server={server} transport={fresh} chatId={id} />
    )
    await waitFor(() => assert.equal(server.connections.length, 3))
    assert.equal(back.getByLabelText("Reply").textContent, "PriorResearch this")
    assert.equal(fresh.getSession(id)?.activeInputSeq, 1)
    await act(async () => {
      server.begin("Later")
      server.finish("Later. Finished.", 1)
    })
    await waitFor(() =>
      assert.equal(
        back.getByLabelText("Reply").textContent,
        "PriorResearch thisLater. Finished."
      )
    )
    assert.equal(server.inputs.length, 1)
    assert.equal(server.readers.size, 0)
  } finally {
    original.dispose()
    fresh.dispose()
  }
})

for (const oldBoundary of [0, 1, undefined]) {
  test(
    "fresh transport fences late stopped output, old completion=" + oldBoundary,
    async () => {
      const server = new ChatServer()
      server.recordHeaders = true
      server.settled = false
      const transport = transportFor(server)
      const load = server.loadTranscript
      server.messages = [question]
      server.loadTranscript = async () =>
        server.savedCursor
          ? {
              ...(await load()),
              cursors: {
                lastInEventId: "2",
                lastOutEventId: server.savedCursor,
              },
            }
          : {
              messages: [question],
              pendingInputSeq: 2,
              stoppedInputSeq: 0,
              cursors: { lastOutEventId: undefined },
            }
      try {
        const view = render(
          <Conversation
            chatId={"gate-" + oldBoundary}
            server={server}
            transport={transport}
          />
        )
        await waitFor(() => assert.equal(server.readers.size, 1))
        await act(async () => server.begin("OLD", "old"))
        assert.equal(view.getByLabelText("Reply").textContent, "Research this")
        if (oldBoundary !== undefined) {
          await act(async () => server.finish("OLD. Finished.", oldBoundary))
          await waitFor(() => assert.equal(server.connections.length, 2))
        }
        await act(async () => {
          server.begin("New", "new")
          server.finish("New. Finished.", 2)
          server.messages = [question, server.messages.at(-1)!]
        })
        await waitFor(() =>
          assert.equal(
            view.getByLabelText("Reply").textContent,
            "Research thisNew. Finished."
          )
        )
        assert.equal(server.inputs.length, 0)
      } finally {
        transport.dispose()
      }
    }
  )
}

for (const phase of ["pending", "acknowledged", "partial"]) {
  test(
    "a fast first Send owns the reader when the mount timer fires: " + phase,
    async (t) => {
      t.mock.timers.enable({ apis: ["setTimeout"] })
      const server = new ChatServer()
      server.recordHeaders = true
      const release = Promise.withResolvers<void>()
      const fetch = server.fetch
      server.fetch = async (...args) => {
        if (String(args[0]).endsWith("/append")) await release.promise
        return fetch(...args)
      }
      const transport = transportFor(server)
      const id = "fast-" + phase
      transport.setSession(id, {
        publicAccessToken: "local",
        isStreaming: false,
      })
      const resume = t.mock.method(transport, "reconnectToStream")
      try {
        const view = render(
          <StrictMode>
            <Messages
              server={server}
              chatId={id}
              initialMessages={[]}
              setup={false}
              transport={transport}
            />
          </StrictMode>
        )
        await act(async () => fireEvent.click(view.getByText("Send")))
        if (phase === "pending") await act(async () => t.mock.timers.tick(0))
        await act(async () => release.resolve())
        assert.equal(server.readers.size, 1)
        if (phase === "acknowledged")
          await act(async () => t.mock.timers.tick(0))
        await act(async () => server.begin())
        assert.match(
          view.getByLabelText("Reply").textContent ?? "",
          /Still researching/
        )
        if (phase === "partial") await act(async () => t.mock.timers.tick(0))
        await act(async () => server.finish("Still researching. Finished.", 1))
        assert.equal(
          view.getByLabelText("Reply").textContent,
          "Research thisStill researching. Finished."
        )
        assert.equal(server.inputs.length, 1)
        assert.equal(server.connections.length, 1)
        assert.equal(server.readers.size, 0)
        assert.equal(resume.mock.callCount(), 0)
      } finally {
        release.resolve()
        transport.dispose()
      }
    }
  )
}

test("an old mount resume yields to Stop, another reader and unmount, independently per chat", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] })
  const server = new ChatServer()
  const transport = transportFor(server)
  const resume = t.mock.fn(async () => {})
  const initialMessages: ChatUIMessage[] = []
  const mount = (chatId: string) => {
    transport.setSession(chatId, {
      publicAccessToken: "local",
      isStreaming: true,
      activeInputSeq: 2,
    })
    return renderHook(() =>
      useResumeChatStream({
        chatId,
        transport,
        initialMessages,
        setup: true,
        resumeStream: resume,
      })
    )
  }
  try {
    mount("stopped")
    mount("superseded")
    mount("disposed").unmount()
    mount("other")
    const { claimReader } = await import("../lib/reply-recovery")
    const current = claimReader(transport, "superseded")
    await requestChatStop(transport, "stopped", false)
    t.mock.timers.tick(0)
    assert.equal(current(), true)
    assert.equal(resume.mock.callCount(), 1)
  } finally {
    transport.dispose()
  }
})

test("an acknowledged first Send survives an empty group page on A to B to A", async () => {
  const server = new ChatServer()
  server.recordHeaders = true
  server.loadTranscript = async () => ({
    messages: [],
    emptyGroup: true,
    cursors: { lastOutEventId: undefined },
  })
  const first = transportFor(server)
  const next = transportFor(server)
  const conversation = (chatId: string, transport: TriggerChatTransport) => (
    <Conversation
      key={chatId}
      chatId={chatId}
      server={server}
      transport={transport}
    />
  )
  try {
    const view = render(conversation("new-group", first))
    const send = await view.findByText("Send")
    await act(async () => fireEvent.click(send))
    await waitFor(() => assert.equal(server.readers.size, 1))
    view.rerender(conversation("unrelated", next))
    await view.findByText("Send")
    assert.equal(view.getByLabelText("Reply").textContent, "")
    view.rerender(conversation("new-group", next))
    await view.findByText("Send")
    assert.equal(view.getByLabelText("Reply").textContent, "Research this")
    await waitFor(() => assert.equal(server.connections.length, 2))
    assert.equal(server.readers.size, 1)
    await act(async () => {
      server.begin()
      server.finish("Still researching. Finished.", 1)
    })
    await waitFor(() =>
      assert.equal(
        view.getByLabelText("Reply").textContent,
        "Research thisStill researching. Finished."
      )
    )
    assert.equal(server.inputs.length, 1)
  } finally {
    first.dispose()
    next.dispose()
  }
})
