// Who may type on the shared computer, and how a person's lease is named.
// The lease key is either a turn (`ai:<runId>:<turn>`) or the person
// (`human:<chatId>:idle` or `human:<chatId>:interrupted`). No new column.

import { z } from "zod"

import { leaseRunId } from "@/lib/computer-lease-policy"

// Inside the gateway's 1 MB client payload and the 16 MB upstream payload.
export const CLIPBOARD_TEXT_MAX_BYTES = 256 * 1024

export const COMPUTER_CONTROL_INTERRUPTED =
  "Open the computer before taking control."

export const RESUME_TASK_TEXT =
  "I've handed the computer back. Re-read the screen and continue the task from where it stands."

export const computerControlActionSchema = z.object({
  action: z.enum(["take", "release", "resume"]),
  viewerId: z
    .string()
    .regex(/^[A-Za-z0-9_-]{43}$/)
    .optional(),
  leaseId: z
    .string()
    .regex(/^[A-Za-z0-9_-]{16,64}$/)
    .optional(),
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
  leaseId?: string
}

export type ComputerResume = {
  chatId: string
  inputSeq?: number
}

export type ComputerControlResult = {
  control: ComputerControl
  resumed?: ComputerResume
}

export type HumanLeaseMode = "idle" | "interrupted" | "released" | "resuming"

// Token is one takeover. Resume uses it as the chat message id, so a repeat
// of the same handoff cannot post a second message. Chat ids have no colons.
const HUMAN_LEASE =
  /^human:([^:]+):(idle|interrupted|released|resuming)(?::([A-Za-z0-9_-]+))?$/

export function humanLeaseKey(
  chatId: string,
  mode: HumanLeaseMode,
  token?: string
) {
  const base = `human:${chatId}:${mode}`
  return token ? `${base}:${token}` : base
}

export function parseHumanLease(runKey: string | null | undefined): {
  chatId: string
  mode: HumanLeaseMode
  token?: string
} | null {
  if (!runKey) return null
  const match = HUMAN_LEASE.exec(runKey)
  if (!match?.[1] || !match[2]) return null
  return {
    chatId: match[1],
    mode: match[2] as HumanLeaseMode,
    ...(match[3] && { token: match[3] }),
  }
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
  const human = parseHumanLease(lease.runKey)
  // Handback frees the computer but leaves the task available to Resume.
  if (human?.mode === "released")
    return {
      ...emptyControl(),
      chatId: lease.chatId ?? human.chatId,
      resumeAvailable: true,
      ...(human.token && { leaseId: human.token }),
    }
  if (!lease.runKey || !leaseActive(lease.expiresAt, now)) return emptyControl()
  if (human) {
    return {
      owner: "you",
      chatId: lease.chatId ?? human.chatId,
      botId: null,
      name: null,
      resumeAvailable: human.mode === "interrupted",
      ...(human.token && { leaseId: human.token }),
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
// Resume task can find the work after a reload. Ordinary viewers share the
// existing human lease. Sign-in rotates its token so its matching handback
// is valid even if the grant response is lost.
export function takeControlDecision(
  current: {
    runKey: string | null
    chatId: string | null
    botId?: string | null
    expiresAt: Date | null
  },
  viewerChatId: string,
  now: number,
  token?: string,
  signIn = false
): {
  runKey: string
  chatId: string
  botId: string | null
  replacedRunId: string | null
} {
  const active = !!current.runKey && leaseActive(current.expiresAt, now)
  const human = parseHumanLease(current.runKey)
  if (human?.mode === "released") {
    const chatId = current.chatId ?? human.chatId
    return {
      runKey: humanLeaseKey(chatId, "interrupted", token),
      chatId,
      botId: current.botId ?? null,
      replacedRunId: null,
    }
  }
  if (active && current.runKey && isHumanLease(current.runKey)) {
    const chatId = current.chatId ?? human?.chatId ?? viewerChatId
    return {
      runKey:
        signIn &&
        human &&
        (human.mode === "idle" || human.mode === "interrupted")
          ? humanLeaseKey(chatId, human.mode, token)
          : current.runKey,
      chatId,
      botId: current.botId ?? null,
      replacedRunId: null,
    }
  }
  const agentRunId =
    active && current.runKey ? leaseRunId(current.runKey) : undefined
  if (agentRunId) {
    const chatId = current.chatId ?? viewerChatId
    return {
      runKey: humanLeaseKey(chatId, "interrupted", token),
      chatId,
      // The bot that was mid-task. Resume addresses that bot, not whoever
      // happens to be first in the chat.
      botId: current.botId ?? null,
      replacedRunId: agentRunId,
    }
  }
  return {
    runKey: humanLeaseKey(viewerChatId, "idle", token),
    chatId: viewerChatId,
    botId: null,
    replacedRunId: null,
  }
}

// One handoff per interrupted lease. `messageId` is stable for the token, so
// posting it again is the same chat message. A second caller sees `resuming`
// and posts that same id instead of minting another.
export function resumeHandoff(
  lease: LeaseView,
  now: number
): {
  chatId: string
  botId: string | null
  messageId: string
  fromKey: string
  resumingKey: string
} | null {
  if (!lease.runKey) return null
  const human = parseHumanLease(lease.runKey)
  if (!human || human.mode === "idle") return null
  if (
    human.mode !== "released" &&
    !(human.mode === "resuming" && lease.expiresAt === null) &&
    !leaseActive(lease.expiresAt, now)
  )
    return null
  const chatId = lease.chatId ?? human.chatId
  return {
    chatId,
    botId: lease.botId,
    messageId: `handback_${human.token ?? chatId}`,
    fromKey: lease.runKey,
    resumingKey:
      human.mode === "resuming"
        ? lease.runKey
        : humanLeaseKey(chatId, "resuming", human.token),
  }
}

// Clipboard text crosses only while the person holds the computer.
export function clipboardSyncAllowed(owner: ControlOwner | null | undefined) {
  return owner === "you"
}

// Permission snapshots arrive while the user may be typing in the composer.
// Only an explicit takeover or a click on the viewer should move focus.
export function applyDesktopInputAccess(
  viewer: { viewOnly: boolean },
  interactive: boolean
) {
  viewer.viewOnly = !interactive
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
  alreadyTried: boolean,
  // An explicit pause also closes with 4410. Reconnecting would resume it.
  pausedByPerson = false
): "reconnect" | "stop" {
  if (pausedByPerson || code !== 4410 || alreadyTried) return "stop"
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
