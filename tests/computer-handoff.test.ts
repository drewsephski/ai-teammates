import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { once } from "node:events"
import { test } from "node:test"
import { WebSocket, WebSocketServer } from "ws"
import {
  COMPUTER_CONTROL_INTERRUPTED,
  sessionCloseRetry,
} from "../lib/computer-control-policy"
import { closeViewer } from "../lib/desktop-bridge"
import {
  confirmDesktopViewer,
  pauseDesktopStreams,
  pendingDesktopPause,
  registerDesktopStream,
  registerDesktopViewer,
} from "../lib/desktop-viewer-registry"
import { DESKTOP_CLOSE } from "../lib/sandbox-policy"
import { startTestDatabase } from "./helpers/test-db"

test("the live-viewer probe requires a pong from that same socket", async () => {
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0 })
  try {
    await once(server, "listening")
    const address = server.address()
    assert.ok(address && typeof address === "object")
    const open = async (autoPong: boolean) => {
      const connecting = once(server, "connection")
      const client = new WebSocket(`ws://127.0.0.1:${address.port}`, {
        autoPong,
      })
      const [socket] = (await connecting) as [WebSocket]
      if (client.readyState !== WebSocket.OPEN) await once(client, "open")
      return socket
    }
    const first = await open(true)
    const second = await open(false)
    const results = await Promise.all([
      confirmDesktopViewer(first),
      confirmDesktopViewer(second, undefined, 25),
    ])
    assert.deepEqual(results, [true, false])
    const requests = new AbortController()
    const pending = confirmDesktopViewer(second, requests.signal)
    requests.abort()
    assert.equal(await pending, false)
  } finally {
    for (const socket of server.clients) socket.terminate()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

test("manual pause closes both viewers with a non-reconnecting code", async () => {
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0 })
  const userId = "shared-pause-fixture"
  try {
    await once(server, "listening")
    const address = server.address()
    assert.ok(address && typeof address === "object")
    const open = async (owner: string) => {
      const connected = once(server, "connection")
      const client = new WebSocket(`ws://127.0.0.1:${address.port}`)
      const [viewer] = (await connected) as [WebSocket]
      const open = registerDesktopStream(owner, () =>
        closeViewer(viewer, DESKTOP_CLOSE.paused)
      )
      viewer.once("close", open)
      return client
    }
    const first = await open(userId)
    const second = await open(userId)
    const other = await open("different-account")
    await assert.rejects(
      pauseDesktopStreams(userId, async () => {
        throw new Error("Synthetic pause failure")
      }),
      /Synthetic pause failure/
    )
    assert.equal(first.readyState, WebSocket.OPEN)
    assert.equal(second.readyState, WebSocket.OPEN)

    let pauses = 0
    const paused = Promise.withResolvers<void>()
    const firstClose = once(first, "close")
    const secondClose = once(second, "close")
    const pause = () =>
      pauseDesktopStreams(userId, async () => {
        pauses++
        await paused.promise
      })
    const request = pause()
    const duplicate = pause()
    assert.ok(pendingDesktopPause(userId))
    paused.resolve()
    await Promise.all([request, duplicate])
    assert.equal(pauses, 1)
    for (const [code, reason] of await Promise.all([firstClose, secondClose])) {
      assert.equal(code, DESKTOP_CLOSE.paused.code)
      assert.equal(reason.toString(), DESKTOP_CLOSE.paused.reason)
      assert.equal(sessionCloseRetry(code, false), "stop")
    }
    assert.equal(other.readyState, WebSocket.OPEN)
    assert.equal(pendingDesktopPause(userId), undefined)
    assert.equal(
      sessionCloseRetry(DESKTOP_CLOSE.sessionEnded.code, false),
      "reconnect"
    )
  } finally {
    for (const socket of server.clients) socket.terminate()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

test("takeover belongs to the live viewer, and release and resume match the granted lease", async () => {
  const database = await startTestDatabase()
  const closeViewers: (() => void)[] = []
  try {
    const { db } = await import("../db")
    const { bots, chats, chatMembers } = await import("../db/schema")
    const computer = await import("../lib/account-computer")
    const { setComputerControl } = await import("../services/chats")
    const userId = "fixture-owner"
    const chatId = "viewer-chat"
    const agent = {
      runKey: "ai:fixture-run:1",
      chatId: "original-chat",
      botId: "original-bot",
    }
    await db
      .insert(bots)
      .values({ id: agent.botId, userId, name: "Fixture", job: "Fixture" })
    await db.insert(chats).values(
      [chatId, agent.chatId].map((id) => ({
        id,
        userId,
        kind: "direct" as const,
      }))
    )
    await db
      .insert(chatMembers)
      .values(
        [chatId, agent.chatId].map((id) => ({ chatId: id, botId: agent.botId }))
      )
    await computer.ensureAccountComputer(userId, {
      create: async () => "fixture-computer",
      remove: async () => {},
      exists: async () => true,
      pause: async () => {},
    })
    await computer.acquireComputerLease(userId, agent, { waitMs: 0 })

    const cancellations: string[] = []
    const wakes: { chatId: string; botId?: string; id: string }[] = []
    let failWake = false
    const action = (
      kind: "take" | "release" | "resume",
      request: {
        viewerId?: string
        leaseId?: string
        signal?: AbortSignal
      } = {}
    ) =>
      setComputerControl(userId, chatId, kind, {
        ...request,
        cancelRun: async (id) => {
          cancellations.push(id)
        },
        postMessage: async (chatId, message, { botId, once } = {}) => {
          assert.equal(
            (await computer.readComputerControl(userId)).owner,
            "none"
          )
          assert.equal(once, true)
          wakes.push({ chatId, botId, id: message.id })
          if (failWake) throw new Error("Synthetic append failure")
          return { inputSeq: 73 }
        },
      })

    const connect = (id: string, isOpen = () => true, viewerChat = chatId) => {
      const close = registerDesktopViewer(id, {
        userId,
        chatId: viewerChat,
        isOpen,
      })
      closeViewers.push(close)
      return close
    }
    const secondViewer = "b".repeat(43)
    const closingViewer = "a".repeat(43)
    connect(secondViewer)
    await assert.rejects(action("take"), {
      message: COMPUTER_CONTROL_INTERRUPTED,
    })
    await assert.rejects(action("take", { viewerId: closingViewer }), {
      message: COMPUTER_CONTROL_INTERRUPTED,
    })
    const wrongChat = "c".repeat(43)
    connect(wrongChat, () => true, agent.chatId)
    await assert.rejects(action("take", { viewerId: wrongChat }), {
      message: COMPUTER_CONTROL_INTERRUPTED,
    })
    const halfOpen = "d".repeat(43)
    closeViewers.push(
      registerDesktopViewer(halfOpen, {
        userId,
        chatId,
        isOpen: () => true,
        confirm: async () => false,
      })
    )
    await assert.rejects(action("take", { viewerId: halfOpen }), {
      message: COMPUTER_CONTROL_INTERRUPTED,
    })
    const finishedViewer = "e".repeat(43)
    const finishedLease = randomUUID()
    connect(finishedViewer)
    await action("release", {
      viewerId: finishedViewer,
      leaseId: finishedLease,
    })
    await assert.rejects(
      action("take", { viewerId: finishedViewer, leaseId: finishedLease }),
      { message: COMPUTER_CONTROL_INTERRUPTED }
    )

    // Each successive check corresponds to dispatch, entry to the transaction,
    // acquiring the row lock, finishing the update, and commit acknowledgment.
    for (const closeAt of [3, 4, 5]) {
      let checks = 0
      const close = connect(closingViewer, () => {
        if (++checks < closeAt) return true
        close()
        return false
      })
      await assert.rejects(action("take", { viewerId: closingViewer }), {
        message: COMPUTER_CONTROL_INTERRUPTED,
      })
      assert.equal(await computer.computerLeaseHeld(userId, agent.runKey), true)
    }
    const closeLogin = connect(closingViewer)
    const cancelled = new AbortController()
    cancelled.abort()
    await assert.rejects(
      action("take", { viewerId: closingViewer, signal: cancelled.signal }),
      {
        message: COMPUTER_CONTROL_INTERRUPTED,
      }
    )
    assert.deepEqual(cancellations, [])

    const previous = await action("take", { viewerId: secondViewer })
    assert.equal(previous.control.owner, "you")
    const loginLease = randomUUID()
    const taken = await action("take", {
      viewerId: closingViewer,
      leaseId: loginLease,
    })
    assert.equal(taken.control.leaseId, loginLease)
    assert.equal(taken.control.owner, "you")
    assert.equal(taken.control.chatId, agent.chatId)
    assert.equal(taken.control.resumeAvailable, true)
    assert.deepEqual(cancellations, ["fixture-run"])
    closeLogin()
    assert.equal(await computer.renewHumanComputerLease(userId), true)
    await action("release", { leaseId: previous.control.leaseId })
    assert.equal(
      (await computer.readComputerControl(userId)).leaseId,
      loginLease
    )
    assert.equal(
      (
        await action("release", {
          viewerId: closingViewer,
          leaseId: loginLease,
        })
      ).control.owner,
      "none"
    )
    assert.deepEqual(wakes, [])

    await computer.acquireComputerLease(userId, agent, { waitMs: 0 })
    const resumed = await action("take", { viewerId: secondViewer })
    const leaseId = resumed.control.leaseId!
    assert.notEqual(leaseId, loginLease)
    await action("release", { leaseId: loginLease })
    assert.equal((await computer.readComputerControl(userId)).leaseId, leaseId)
    const handedBack = await action("release", { leaseId })
    assert.equal(handedBack.control.owner, "none")
    assert.equal(handedBack.control.resumeAvailable, true)
    assert.equal(await computer.renewHumanComputerLease(userId), false)
    assert.deepEqual(wakes, [])
    failWake = true
    await assert.rejects(
      action("resume", { leaseId }),
      /Synthetic append failure/
    )
    assert.equal(
      (await computer.readComputerControl(userId)).resumeAvailable,
      true
    )
    failWake = false
    const replies = await Promise.all([
      action("resume", { leaseId }),
      action("resume", { leaseId }),
    ])
    assert.deepEqual(
      replies.flatMap((reply) => (reply.resumed ? [reply.resumed] : [])),
      [{ chatId: agent.chatId, inputSeq: 73 }]
    )
    assert.equal((await action("resume", { leaseId })).resumed, undefined)
    const expected = {
      chatId: agent.chatId,
      botId: agent.botId,
      id: `handback_${leaseId}`,
    }
    assert.deepEqual(wakes, [expected, expected])
  } finally {
    for (const close of closeViewers) close()
    await database.stop()
  }
})
