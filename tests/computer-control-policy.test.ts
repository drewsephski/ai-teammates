import assert from "node:assert/strict"
import test from "node:test"

import {
  CLIPBOARD_TEXT_MAX_BYTES,
  clampClipboardText,
  clientInputAllowed,
  computerBarLabel,
  computerControlView,
  computerInUseByForLease,
  computerStartLabel,
  humanLeaseKey,
  isHumanLease,
  resumeHandoff,
  resumeTaskMessage,
  sessionCloseRetry,
  takeControlDecision,
  RESUME_TASK_TEXT,
} from "../lib/computer-control-policy"

const now = 1_000_000
const later = new Date(now + 60_000)
const earlier = new Date(now - 1)

test("a human lease is not another bot, and resume is only the interrupted one", () => {
  const idle = {
    runKey: humanLeaseKey("chat_a", "idle"),
    chatId: "chat_a",
    botId: null,
    name: null,
    expiresAt: later,
  }
  assert.equal(computerInUseByForLease(idle, now), null)
  assert.equal(isHumanLease(idle.runKey), true)
  assert.deepEqual(computerControlView(idle, now), {
    owner: "you",
    chatId: "chat_a",
    botId: null,
    name: null,
    resumeAvailable: false,
  })
  assert.equal(resumeTaskMessage(computerControlView(idle, now)), null)

  const interrupted = {
    ...idle,
    runKey: humanLeaseKey("chat_b", "interrupted"),
    chatId: "chat_b",
  }
  const control = computerControlView(interrupted, now)
  assert.equal(control.resumeAvailable, true)
  assert.deepEqual(resumeTaskMessage(control), {
    chatId: "chat_b",
    text: RESUME_TASK_TEXT,
  })
  assert.equal(RESUME_TASK_TEXT.startsWith("routine_"), false)
  assert.equal(RESUME_TASK_TEXT.includes("!"), false)
})

test("an expired or empty lease belongs to nobody", () => {
  const expired = computerControlView(
    {
      runKey: humanLeaseKey("chat_a", "interrupted"),
      chatId: "chat_a",
      botId: null,
      name: null,
      expiresAt: earlier,
    },
    now
  )
  assert.equal(expired.owner, "none")
  assert.equal(expired.resumeAvailable, false)
  assert.equal(
    computerControlView(
      {
        runKey: null,
        chatId: null,
        botId: null,
        name: null,
        expiresAt: null,
      },
      now
    ).owner,
    "none"
  )
})

test("a bot lease names that bot and does not offer resume", () => {
  const control = computerControlView(
    {
      runKey: "ai:run_1:2",
      chatId: "chat_a",
      botId: "bot_a",
      name: "Quill",
      expiresAt: later,
    },
    now
  )
  assert.deepEqual(control, {
    owner: "bot",
    chatId: "chat_a",
    botId: "bot_a",
    name: "Quill",
    resumeAvailable: false,
  })
  assert.deepEqual(
    computerInUseByForLease(
      {
        runKey: "ai:run_1:2",
        chatId: "chat_a",
        botId: "bot_a",
        name: "Quill",
        expiresAt: later,
      },
      now
    ),
    { botId: "bot_a", name: "Quill" }
  )
})

test("client input is blocked only while a bot holds the lease", () => {
  assert.equal(
    clientInputAllowed({ runKey: "ai:run_1:1", expiresAt: later }, now),
    false
  )
  assert.equal(
    clientInputAllowed(
      { runKey: humanLeaseKey("chat_a", "idle"), expiresAt: later },
      now
    ),
    true
  )
  assert.equal(
    clientInputAllowed(
      { runKey: humanLeaseKey("chat_a", "interrupted"), expiresAt: later },
      now
    ),
    true
  )
  assert.equal(clientInputAllowed({ runKey: null, expiresAt: null }, now), true)
  assert.equal(
    clientInputAllowed({ runKey: "ai:run_1:1", expiresAt: earlier }, now),
    true
  )
})

test("take control replaces a live agent lease and keeps a human one", () => {
  const replaced = takeControlDecision(
    { runKey: "ai:run_9:3", chatId: "chat_work", expiresAt: later },
    "chat_watch",
    now
  )
  assert.equal(replaced.runKey, humanLeaseKey("chat_work", "interrupted"))
  assert.equal(replaced.chatId, "chat_work")
  assert.equal(replaced.replacedRunId, "run_9")

  const shared = takeControlDecision(
    {
      runKey: humanLeaseKey("chat_work", "interrupted"),
      chatId: "chat_work",
      expiresAt: later,
    },
    "chat_other",
    now
  )
  assert.equal(shared.runKey, humanLeaseKey("chat_work", "interrupted"))
  assert.equal(shared.chatId, "chat_work")
  assert.equal(shared.replacedRunId, null)

  const fresh = takeControlDecision(
    { runKey: null, chatId: null, expiresAt: null },
    "chat_watch",
    now
  )
  assert.equal(fresh.runKey, humanLeaseKey("chat_watch", "idle"))
  assert.equal(fresh.replacedRunId, null)
})

test("an expired agent lease is an idle human lease, not a cancelled run", () => {
  const decision = takeControlDecision(
    { runKey: "ai:run_9:3", chatId: "chat_work", expiresAt: earlier },
    "chat_watch",
    now
  )
  assert.equal(decision.runKey, humanLeaseKey("chat_watch", "idle"))
  assert.equal(decision.replacedRunId, null)
})

test("start labels stay distinct from resume task", () => {
  assert.equal(computerStartLabel("none"), "Start computer")
  assert.equal(computerStartLabel("paused"), "Resume computer")
  assert.equal(computerStartLabel("running"), "Watch")
  assert.equal(computerBarLabel({ phase: "starting" }), "Starting computer")
  assert.equal(computerBarLabel({ phase: "reconnecting" }), "Reconnecting")
  assert.equal(computerBarLabel({ phase: "watching" }), "Watching")
  assert.equal(computerBarLabel({ phase: "control" }), "You're in control")
  assert.equal(
    computerBarLabel({ phase: "bot", botName: "Quill" }),
    "Quill is using the computer"
  )
})

test("only a 4410 close reconnects, and only once", () => {
  assert.equal(sessionCloseRetry(4410, false), "reconnect")
  assert.equal(sessionCloseRetry(4410, true), "stop")
  assert.equal(sessionCloseRetry(4410, false, true), "stop")
  assert.equal(sessionCloseRetry(4429, false), "stop")
  assert.equal(sessionCloseRetry(4503, false), "stop")
  assert.equal(sessionCloseRetry(1006, false), "stop")
})

test("resume names the interrupted chat and bot, and repeats the same message id", () => {
  const token = "take1"
  const decision = takeControlDecision(
    {
      runKey: "ai:run_9:3",
      chatId: "chat_work",
      botId: "bot_quill",
      expiresAt: later,
    },
    "chat_watch",
    now,
    token
  )
  assert.equal(decision.chatId, "chat_work")
  assert.equal(decision.botId, "bot_quill")
  assert.equal(decision.replacedRunId, "run_9")
  const lease = {
    runKey: decision.runKey,
    chatId: decision.chatId,
    botId: decision.botId,
    name: null,
    expiresAt: later,
  }
  const first = resumeHandoff(lease, now)
  const again = resumeHandoff({ ...lease, runKey: first!.resumingKey }, now)
  assert.equal(first?.chatId, "chat_work")
  assert.equal(first?.botId, "bot_quill")
  assert.equal(first?.messageId, `handback_${token}`)
  assert.equal(again?.messageId, first?.messageId)
  assert.equal(again?.resumingKey, first?.resumingKey)
  assert.equal(
    resumeHandoff(
      { ...lease, runKey: humanLeaseKey("chat_work", "idle", token) },
      now
    ),
    null
  )
})

test("clipboard text is capped on a character boundary", () => {
  const small = "hello"
  assert.equal(clampClipboardText(small), small)
  const big = "é".repeat(CLIPBOARD_TEXT_MAX_BYTES)
  const clamped = clampClipboardText(big)
  assert.ok(
    new TextEncoder().encode(clamped).byteLength <= CLIPBOARD_TEXT_MAX_BYTES
  )
  assert.ok(clamped.length < big.length)
  assert.equal(clamped.includes("\uFFFD"), false)
})
