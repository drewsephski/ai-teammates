import { stopGate, clearGate } from "./turn-handoff"
import type { TriggerChatTransport } from "@trigger.dev/sdk/chat"
import type { UIMessageChunk } from "ai"
import type { ChatUIMessage } from "./sandbox-tools"

export class ReplyUnconfirmed extends Error {
  constructor() {
    super("Reopen the chat to check for the reply before sending again.")
  }
}

type Snapshot = {
  messages: unknown[]
  cursors?: { lastInEventId?: string; lastOutEventId?: string }
  setupStopped?: boolean
  pendingInputSeq?: number
}
export type ReplyRecovery = {
  checking?: boolean
  load: (id: string) => Promise<Snapshot>
  restore: (promptId: string, messages: ChatUIMessage[]) => void
}

// A new write or resume supersedes work waiting on the prior screen. Keep
// ownership local to a transport. Different chats can resume independently.
const owners = new WeakMap<object, Map<string, symbol>>()
export function readerOwner(transport: object, chatId: string) {
  return owners.get(transport)?.get(chatId)
}

export function claimReader(
  transport: object,
  chatId: string,
  signal?: AbortSignal
) {
  let chats = owners.get(transport)
  if (!chats) owners.set(transport, (chats = new Map()))
  const ticket = Symbol()
  chats.set(chatId, ticket)
  return () => !signal?.aborted && chats.get(chatId) === ticket
}

const pause = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms))
const valid = (n?: number): n is number =>
  n !== undefined && Number.isSafeInteger(n) && n >= 0

type Resume = Parameters<TriggerChatTransport["reconnectToStream"]>[0]

// setSession cannot restore the SDK's private Stop gate. On a fresh
// transport, drain through the stopped input's completion without rendering
// its chunks. Use the public turn-completed event for attribution. If that
// boundary never arrived, only a verified transcript can supply the answer.
export async function reconnect(
  transport: TriggerChatTransport,
  options: Resume,
  recovery?: ReplyRecovery
) {
  const { chatId, abortSignal } = options
  if (abortSignal?.aborted) return null
  const current = claimReader(transport, chatId, abortSignal)
  const gate = stopGate(transport, chatId)
  const expected = transport.getSession(chatId)
  if (
    !gate ||
    !expected?.isStreaming ||
    (expected.activeInputSeq !== gate.seq &&
      expected.activeInputSeq !== gate.previous)
  )
    return openActive(transport, options, current)
  if (!recovery) throw new ReplyUnconfirmed()
  transport.setSession(chatId, { ...expected, activeInputSeq: gate.previous })
  const source = await openActive(transport, options, current)
  if (!source) return null
  let reader = source.getReader()
  let draining = true
  let cancelled = false
  const owned = () => !cancelled && current()
  const filtered = new ReadableStream<UIMessageChunk>({
    async pull(controller) {
      if (draining) {
        while (owned() && !(await reader.read()).done) {
          // Drop the superseded turn, including partial tool and text data.
        }
        if (!owned()) return controller.close()
        const session = transport.getSession(chatId)
        if (
          !session ||
          session.isStreaming !== false ||
          !session.lastEventId ||
          session.activeInputSeq !== undefined ||
          stopGate(transport, chatId) !== gate
        )
          throw new ReplyUnconfirmed()
        clearGate(transport, chatId)
        // The committed input cursor can include the intervening Stop.
        // Never treat the new Send's own completion as the old one.
        const includesStop =
          gate.seq === gate.previous + 2 && gate.completed === gate.previous + 1
        if (gate.completed !== gate.previous && !includesStop)
          throw new MissingBoundary()
        transport.setSession(chatId, {
          ...session,
          isStreaming: true,
          activeInputSeq: gate.seq,
        })
        const next = await openActive(transport, options, owned)
        if (!next) {
          if (owned()) throw new ReplyUnconfirmed()
          return controller.close()
        }
        reader = next.getReader()
        draining = false
      }
      const result = await reader.read()
      if (result.done || !owned()) controller.close()
      else controller.enqueue(result.value)
    },
    cancel() {
      cancelled = true
      return reader.cancel().catch(() => {})
    },
  })
  return recoverReply(
    filtered,
    transport,
    chatId,
    gate.promptId,
    owned,
    recovery,
    gate.seq
  )
}

// A settled EOF clears isStreaming but leaves activeInputSeq intact.
// Only turn-complete clears the sequence. A proxy may return the settled
// tail of the previous turn even when the SDK did not request a peek.
export async function openActive(
  transport: TriggerChatTransport,
  options: Resume,
  current: () => boolean,
  initial?: ReadableStream<UIMessageChunk>
) {
  const { chatId } = options
  const expected = transport.getSession(chatId)
  const stream = initial ?? (await openWithRetry(transport, options, current))
  if (!stream || !expected?.isStreaming || !valid(expected.activeInputSeq))
    return stream
  let reader = stream.getReader()
  let cancelled = false
  const delays = [125, 350, 1000]
  const owned = () => !cancelled && current()
  return new ReadableStream<UIMessageChunk>({
    async pull(controller) {
      while (owned()) {
        const result = await reader.read()
        if (!result.done) {
          if (owned()) controller.enqueue(result.value)
          return
        }
        const session = transport.getSession(chatId)
        if (
          !owned() ||
          !session ||
          session.activeInputSeq !== expected.activeInputSeq ||
          session.publicAccessToken !== expected.publicAccessToken ||
          session.isStreaming !== false ||
          session.closed
        )
          break
        const ms = delays.shift()
        if (ms === undefined) throw new ReplyUnconfirmed()
        await pause(ms)
        const still = transport.getSession(chatId)
        if (
          !owned() ||
          !still ||
          still.isStreaming !== false ||
          still.closed ||
          still.lastEventId !== session.lastEventId ||
          still.activeInputSeq !== session.activeInputSeq ||
          still.publicAccessToken !== session.publicAccessToken
        )
          break
        // Rebuilding a live send would clear its private Stop filter.
        // Never reconnect an unfiltered reader in the middle of that gate.
        if (initial && stopGate(transport, chatId)) throw new ReplyUnconfirmed()
        transport.setSession(chatId, { ...still, isStreaming: true })
        const next = await openWithRetry(transport, options, owned)
        if (!next) break
        reader = next.getReader()
      }
      controller.close()
    },
    cancel() {
      cancelled = true
      return reader.cancel().catch(() => {})
    },
  })
}

// The SDK may still be removing the previous SSE registration after
// cancel() resolved. Only retry null for an unchanged, known active turn.
async function openWithRetry(
  transport: TriggerChatTransport,
  options: Resume,
  current: () => boolean
) {
  const { chatId } = options
  const expected = transport.getSession(chatId)
  const open = async () => {
    const stream = await transport.reconnectToStream(options)
    if (stream && !current()) {
      await stream.cancel().catch(() => {})
      return null
    }
    return stream
  }
  const stream = await open()
  if (
    stream ||
    !expected?.isStreaming ||
    !valid(expected.activeInputSeq) ||
    expected.closed
  )
    return stream
  for (const ms of [25, 50, 100, 200, 400]) {
    await pause(ms)
    const session = transport.getSession(chatId)
    if (
      !current() ||
      !session?.isStreaming ||
      session.closed ||
      session.activeInputSeq !== expected.activeInputSeq ||
      session.lastEventId !== expected.lastEventId ||
      session.publicAccessToken !== expected.publicAccessToken
    )
      return null
    const next = await open()
    if (next) return next
  }
  if (!current()) return null
  throw new ReplyUnconfirmed()
}

class MissingBoundary extends Error {}

// Receipts and usage metadata alone do not constitute a visible reply.
// Do not report a failed or unfinished turn as successful on restoration.
export function completeReply(messages: ChatUIMessage[]) {
  if (!messages.length || messages.some((m) => m.role !== "assistant"))
    return false
  const parts = messages.flatMap((m) => m.parts)
  if (
    parts.some(
      (p) =>
        (p.type === "data-turnUsage" && p.data.failed) ||
        (p.type === "text" && p.state === "streaming")
    )
  )
    return false
  return parts.some(
    (p) =>
      (p.type === "text" && !!p.text.trim()) ||
      p.type === "file" ||
      (p.type.startsWith("tool-") &&
        "state" in p &&
        p.state === "output-available")
  )
}

function verified(
  snapshot: Snapshot,
  promptId: string,
  seq: number,
  boundary: string
) {
  if (
    snapshot.setupStopped ||
    snapshot.pendingInputSeq !== undefined ||
    snapshot.cursors?.lastInEventId !== String(seq) ||
    snapshot.cursors.lastOutEventId !== boundary
  )
    return
  // Both app loaders validate message shapes. A later prompt, a missing
  // assistant or an old answer alone is never proof for this Send.
  const messages = snapshot.messages as ChatUIMessage[]
  const index = messages.findIndex(
    (m) => m.id === promptId && m.role === "user"
  )
  if (
    index < 0 ||
    index === messages.length - 1 ||
    !messages.slice(index + 1).every((m) => m.role === "assistant")
  )
    return
  if (!completeReply(messages.slice(index + 1))) throw new ReplyUnconfirmed()
  return messages
}

// The SDK writes the completion before saving its transcript. Bound the
// whole read, including a hung request. Late results have no side effects.
async function readReply(
  recovery: ReplyRecovery,
  chatId: string,
  promptId: string,
  seq: number,
  boundary: string,
  current: () => boolean
) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let timedOut = false
  const expired = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => {
      timedOut = true
      resolve(undefined)
    }, 3000)
  })
  try {
    for (const ms of [0, 100, 300, 700]) {
      if (ms) await Promise.race([pause(ms), expired])
      if (timedOut || !current()) return
      const snapshot = await Promise.race([
        recovery.load(chatId).catch(() => null),
        expired,
      ])
      if (!current() || snapshot === undefined) return
      if (snapshot) {
        const messages = verified(snapshot, promptId, seq, boundary)
        if (messages) return messages
      }
    }
  } finally {
    clearTimeout(timer)
  }
}

// Keep the SDK's supersede gate. If it swallowed the newer completion,
// recover the authoritative snapshot instead of replaying unlabelled SSE.
export function recoverReply<T extends UIMessageChunk>(
  stream: ReadableStream<T>,
  transport: TriggerChatTransport,
  chatId: string,
  promptId: string,
  owner: () => boolean,
  recovery: ReplyRecovery,
  seq = transport.getSession(chatId)?.activeInputSeq,
  requireSnapshot = false
) {
  const reader = stream.getReader()
  let cancelled = false
  return new ReadableStream<T>({
    async pull(controller) {
      try {
        if (requireSnapshot) {
          while (owner() && !(await reader.read()).done) {
            // Content before this turn's completion is unattributed.
          }
          if (!owner()) return controller.close()
          throw new MissingBoundary()
        }
        const result = await reader.read()
        if (result.done) controller.close()
        else controller.enqueue(result.value)
      } catch (error) {
        if (
          !(error instanceof MissingBoundary) &&
          (!(error instanceof Error) ||
            error.message !== "The previous turn's output was lost. Try again.")
        )
          throw error
        const ended = transport.getSession(chatId)
        const boundary = ended?.lastEventId
        if (cancelled) return
        if (!owner()) return controller.close()
        if (
          !valid(seq) ||
          !boundary ||
          ended.isStreaming !== false ||
          ended.activeInputSeq !== undefined
        )
          throw new ReplyUnconfirmed()
        const current = () => {
          const session = transport.getSession(chatId)
          return (
            !cancelled &&
            owner() &&
            session?.isStreaming === false &&
            session.activeInputSeq === undefined &&
            session.lastEventId === boundary &&
            session.publicAccessToken === ended.publicAccessToken
          )
        }
        recovery.checking = true
        const saved = await readReply(
          recovery,
          chatId,
          promptId,
          seq,
          boundary,
          current
        ).finally(() => {
          recovery.checking = false
        })
        if (cancelled) return
        if (current()) {
          if (!saved) throw new ReplyUnconfirmed()
          recovery.restore(promptId, saved)
        }
        controller.close()
      }
    },
    cancel() {
      cancelled = true
      return reader.cancel().catch(() => {})
    },
  })
}
