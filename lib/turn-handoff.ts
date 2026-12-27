import type { TriggerChatTransport } from "@trigger.dev/sdk/chat"
import type { ChatUIMessage } from "./sandbox-tools"

type Snapshot = {
  emptyGroup?: boolean
  messages: unknown[]
  pendingInputSeq?: number
  setupStopped?: boolean
  stoppedInputSeq?: number
  cursors?: { lastInEventId?: string; lastOutEventId?: string }
}

type Receipt = {
  prompt: ChatUIMessage
  previousId?: string
  seq: number
  stopped?: number
  expires: number
  timer: ReturnType<typeof setTimeout>
}

// A keyed remount can race both stores. Bridge that window in this runtime
// only. Require the authenticated transcript and a matching predecessor
// before inserting local content into an established conversation.
const recent = new Map<string, Receipt>()
const stops = new WeakMap<
  object,
  Map<string, { previous: number; restored: boolean; rejected?: boolean }>
>()
type Gate = {
  seq: number
  previous: number
  promptId: string
  completed?: number
}
const gates = new WeakMap<object, Map<string, Gate>>()

function perChat<T>(store: WeakMap<object, Map<string, T>>, transport: object) {
  let map = store.get(transport)
  if (!map) store.set(transport, (map = new Map()))
  return map
}

function forget(chatId: string) {
  clearTimeout(recent.get(chatId)?.timer)
  recent.delete(chatId)
}

export function rememberStop(
  transport: Partial<Pick<TriggerChatTransport, "getSession">>,
  chatId: string
) {
  const previous = transport.getSession?.(chatId)?.activeInputSeq
  forget(chatId)
  if (previous !== undefined)
    perChat(stops, transport).set(chatId, { previous, restored: false })
}

// A rejected Stop never arms the SDK's private suppression. Drain the
// stopped turn on a fresh reader before exposing any later output.
export function rejectedStop(transport: object, chatId: string) {
  const stop = stops.get(transport)?.get(chatId)
  if (stop) stop.rejected = true
}

export function rememberSubmit(
  transport: TriggerChatTransport,
  chatId: string,
  messages: ChatUIMessage[]
) {
  const prompt = messages.at(-1)
  const seq = transport.getSession(chatId)?.activeInputSeq
  if (
    prompt?.role !== "user" ||
    seq === undefined ||
    !Number.isSafeInteger(seq) ||
    seq < 0
  )
    return
  const stopped = stops.get(transport)?.get(chatId)
  stops.get(transport)?.delete(chatId)
  forget(chatId)
  const now = Date.now()
  for (const [id, item] of recent)
    if (item.expires <= now || recent.size >= 16) forget(id)
  const ttl = 5 * 60_000
  const timer = setTimeout(() => forget(chatId), ttl)
  timer.unref?.()
  const receipt = {
    timer,
    prompt,
    seq,
    previousId: messages.at(-2)?.id,
    stopped: stopped?.previous,
    expires: now + ttl,
  }
  // Foreground recovery can call setSession on this same transport,
  // resetting the SDK's private gate before the old turn has finished.
  clearGate(transport, chatId)
  if (stopped && stopped.previous < seq) {
    perChat(gates, transport).set(chatId, {
      seq,
      previous: stopped.previous,
      promptId: prompt.id,
    })
  }
  recent.set(chatId, receipt)
  return stopped?.rejected
    ? "drain"
    : stopped?.restored
      ? "snapshot"
      : undefined
}

export function withHandoff<T extends Snapshot>(
  transport: object,
  chatId: string,
  snapshot: T
): T {
  const local = recent.get(chatId)
  const messages = snapshot.messages as ChatUIMessage[]
  let result = snapshot
  const pending = snapshot.pendingInputSeq
  let stopped = snapshot.stoppedInputSeq
  if (local) {
    const index = messages.findIndex(
      (m) => m.role === "user" && m.id === local.prompt.id
    )
    if (
      local.expires <= Date.now() ||
      // The server reports the input immediately before Stop. A stale
      // page ending at Stop 3 cannot cancel an acknowledged Send 4.
      (snapshot.setupStopped &&
        (stopped === undefined || stopped + 1 >= local.seq)) ||
      Number(snapshot.cursors?.lastInEventId) >= local.seq ||
      (pending !== undefined && pending > local.seq) ||
      (index >= 0 && index < messages.length - 1)
    ) {
      forget(chatId)
    } else if (
      index >= 0 ||
      // Only the first prompt has no predecessor. Require an explicit
      // empty group from the authenticated loader, with no later evidence.
      (snapshot.emptyGroup === true &&
        messages.length === 0 &&
        local.previousId === undefined &&
        local.stopped === undefined &&
        stopped === undefined &&
        pending === undefined &&
        snapshot.cursors?.lastInEventId === undefined &&
        snapshot.cursors?.lastOutEventId === undefined) ||
      (local.previousId &&
        messages.at(-1)?.id === local.previousId &&
        pending === undefined)
    ) {
      result = {
        ...snapshot,
        messages: index >= 0 ? messages : [...messages, local.prompt],
        ...(snapshot.emptyGroup && { emptyGroup: false }),
        setupStopped: false,
        pendingInputSeq: local.seq,
      }
      stopped ??= local.stopped
    }
  }
  const seq = result.pendingInputSeq
  const prompt = (result.messages as ChatUIMessage[]).at(-1)
  // A Send after reopening a stopped conversation also lacks the
  // private SDK gate. Require its own saved transcript before rendering.
  if (result.setupStopped && stopped !== undefined)
    perChat(stops, transport).set(chatId, { previous: stopped, restored: true })
  else stops.get(transport)?.delete(chatId)
  const map = perChat(gates, transport)
  map.delete(chatId)
  if (
    seq !== undefined &&
    stopped !== undefined &&
    stopped < seq &&
    prompt?.role === "user"
  ) {
    map.set(chatId, { seq, previous: stopped, promptId: prompt.id })
  }
  return result
}

export function stopGate(transport: object, chatId: string) {
  return gates.get(transport)?.get(chatId)
}

export function observeBoundary(
  transport: object,
  chatId: string,
  seq: number
) {
  const gate = stopGate(transport, chatId)
  if (gate) gate.completed = seq
}

export function clearGate(transport: object, chatId: string) {
  gates.get(transport)?.delete(chatId)
}
