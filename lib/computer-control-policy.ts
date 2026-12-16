// Who may type on the shared computer, and how a person's lease is named.
// The lease key is either a turn (`ai:<runId>:<turn>`) or the person
// (`human:<chatId>:idle` or `human:<chatId>:interrupted`). No new column.

import { z } from "zod"

import { leaseRunId } from "@/lib/computer-lease-policy"

// Inside the gateway's 1 MB client payload and the 16 MB upstream payload.
export const CLIPBOARD_TEXT_MAX_BYTES = 256 * 1024

export const RESUME_TASK_TEXT =
  "I've handed the computer back. Re-read the screen and continue the task from where it stands."

export const computerControlActionSchema = z.object({
  action: z.enum(["take", "release", "resume"]),
})

export type ComputerControlAction = z.infer<
  typeof computerControlActionSchema
>["action"]

export type ControlOwner = "you" | "bot" | "none"

export type ComputerControl = {
  owner: ControlOwner
  chatId: string | null
  botId: string | null
  name: string | null
  resumeAvailable: boolean
}

export type HumanLeaseMode = "idle" | "interrupted"

const HUMAN_LEASE = /^human:([^:]+):(idle|interrupted)$/

export function humanLeaseKey(chatId: string, mode: HumanLeaseMode) {
  return `human:${chatId}:${mode}`
}

export function parseHumanLease(runKey: string | null | undefined): {
  chatId: string
  mode: HumanLeaseMode
} | null {
  if (!runKey) return null
  const match = HUMAN_LEASE.exec(runKey)
  if (!match?.[1] || !match[2]) return null
  return { chatId: match[1], mode: match[2] as HumanLeaseMode }
}

export function isHumanLease(runKey: string | null | undefined) {
  return parseHumanLease(runKey) !== null
}

export function leaseActive(expiresAt: Date | null | undefined, now: number) {
  return !!expiresAt && expiresAt.getTime() > now
}

export type LeaseView = {
  runKey: string | null
  chatId: string | null
  botId: string | null
  name: string | null
  expiresAt: Date | null
}

const emptyControl = (): ComputerControl => ({
  owner: "none",
  chatId: null,
  botId: null,
  name: null,
  resumeAvailable: false,
})

// Installed apps read `inUseBy` and must not be told a person is "another bot".
export function computerInUseByForLease(lease: LeaseView, now: number) {
  if (!lease.runKey || !leaseActive(lease.expiresAt, now)) return null
  if (isHumanLease(lease.runKey)) return null
  return { botId: lease.botId ?? "", name: lease.name ?? "Another bot" }
}

export function computerControlView(
  lease: LeaseView,
  now: number
): ComputerControl {
  if (!lease.runKey || !leaseActive(lease.expiresAt, now)) return emptyControl()
  const human = parseHumanLease(lease.runKey)
  if (human) {
    return {
      owner: "you",
      chatId: lease.chatId ?? human.chatId,
      botId: null,
      name: null,
      resumeAvailable: human.mode === "interrupted",
    }
  }
  return {
    owner: "bot",
    chatId: lease.chatId,
    botId: lease.botId,
    name: lease.name,
    resumeAvailable: false,
  }
}

// Key, pointer and client cut text are dropped only while a bot's turn holds
// an unexpired lease. An empty lease and a human lease both allow typing, so
// every screen on the account can type while the person has control, and an
// installed build can still type when nobody holds the computer.
export function clientInputAllowed(
  lease: { runKey: string | null; expiresAt: Date | null },
  now: number
) {
  if (!lease.runKey || !leaseActive(lease.expiresAt, now)) return true
  return isHumanLease(lease.runKey)
}

// Replacing a live agent lease keeps that chat and marks it interrupted, so
// Resume task can find the work after a reload. A live human lease stays as
// it is: control is shared by the account's screens, not pinned to one.
export function takeControlDecision(
  current: {
    runKey: string | null
    chatId: string | null
    expiresAt: Date | null
  },
  viewerChatId: string,
  now: number
): { runKey: string; chatId: string; replacedRunId: string | null } {
  const active = !!current.runKey && leaseActive(current.expiresAt, now)
  if (active && current.runKey && isHumanLease(current.runKey)) {
    const human = parseHumanLease(current.runKey)
    return {
      runKey: current.runKey,
      chatId: current.chatId ?? human?.chatId ?? viewerChatId,
      replacedRunId: null,
    }
  }
  const agentRunId =
    active && current.runKey ? leaseRunId(current.runKey) : undefined
  if (agentRunId) {
    const chatId = current.chatId ?? viewerChatId
    return {
      runKey: humanLeaseKey(chatId, "interrupted"),
      chatId,
      replacedRunId: agentRunId,
    }
  }
  return {
    runKey: humanLeaseKey(viewerChatId, "idle"),
    chatId: viewerChatId,
    replacedRunId: null,
  }
}

// Resume task posts one attended message. Hand control back does not.
export function resumeTaskMessage(control: ComputerControl) {
  if (!control.resumeAvailable || !control.chatId) return null
  return { chatId: control.chatId, text: RESUME_TASK_TEXT }
}

export function computerStartLabel(
  state: "none" | "paused" | "running"
): "Start computer" | "Resume computer" | "Watch" {
  if (state === "running") return "Watch"
  if (state === "paused") return "Resume computer"
  return "Start computer"
}

export function computerBarLabel(input: {
  phase: "starting" | "reconnecting" | "watching" | "control" | "bot"
  botName?: string | null
}) {
  if (input.phase === "starting") return "Starting computer"
  if (input.phase === "reconnecting") return "Reconnecting"
  if (input.phase === "control") return "You're in control"
  if (input.phase === "bot" && input.botName)
    return `${input.botName} is using the computer`
  return "Watching"
}

// A 4410 close (Hobby's session cap) reconnects once. 4429 and 4503 stay manual.
export function sessionCloseRetry(
  code: number | undefined,
  alreadyTried: boolean
): "reconnect" | "stop" {
  if (code !== 4410 || alreadyTried) return "stop"
  return "reconnect"
}

// Cuts on a UTF-8 boundary. The bridge never logs what was cut.
export function clampClipboardText(text: string) {
  const encoded = new TextEncoder().encode(text)
  if (encoded.byteLength <= CLIPBOARD_TEXT_MAX_BYTES) return text
  const cut = encoded.slice(0, CLIPBOARD_TEXT_MAX_BYTES)
  return new TextDecoder("utf-8", { fatal: false })
    .decode(cut)
    .replace(/\uFFFD$/, "")
}
