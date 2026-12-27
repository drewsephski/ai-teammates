import {
  rememberStop,
  rememberSubmit,
  clearGate,
  rejectedStop,
} from "./turn-handoff"
import {
  claimReader,
  reconnect,
  recoverReply,
  openActive,
  ReplyUnconfirmed,
  type ReplyRecovery,
} from "./reply-recovery"
import type { TriggerChatTransport } from "@trigger.dev/sdk/chat"
import type { ChatTransport } from "ai"
import type { ChatUIMessage } from "./sandbox-tools"

// SDK Send and Stop both replace the active reader *after* their append.
// Order those mutations across remounts, even with a new transport. Only
// wait for the append and reader handoff, never for the worker's reply.
const writes = new Map<string, Promise<void>>()

function write<T>(chatId: string, run: () => Promise<T>): Promise<T> {
  const previous = writes.get(chatId)
  const result = previous ? previous.then(run) : run()
  const clear = () => {
    if (writes.get(chatId) === done) writes.delete(chatId)
  }
  const done = result.then(clear, clear)
  writes.set(chatId, done)
  return result
}

// Re-read the durable transcript once the previous screen's append settles.
// On timeout leave the write fenced and let the person retry opening.
export async function waitForChatWrites(chatId: string) {
  const pending = writes.get(chatId)
  if (!pending) return
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      pending,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () =>
            reject(new Error("Still waiting for the chat to sync. Try again.")),
          15000
        )
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

// useChat aborts on unmount. Trigger treats a send's abort signal as a backend
// Stop command, so leave cancellation to the reader and our explicit Stop button.
// Cancelling the reader still closes the SSE connection without stopping the task.
export function navigationChatTransport(
  transport: TriggerChatTransport
): ChatTransport<ChatUIMessage> & {
  attachRecovery: (
    load: ReplyRecovery["load"],
    update: (fn: (messages: ChatUIMessage[]) => ChatUIMessage[]) => void
  ) => () => void
} {
  let recovery: ReplyRecovery | undefined
  return {
    attachRecovery(load, update) {
      const target: ReplyRecovery = {
        load,
        restore(id, saved) {
          if (recovery === target)
            update((current) => (current.at(-1)?.id === id ? saved : current))
        },
      }
      recovery = target
      return () => {
        if (recovery === target) recovery = undefined
      }
    },
    sendMessages: (options) => {
      const { chatId, abortSignal } = options
      const current = claimReader(transport, chatId, abortSignal)
      return write(chatId, async () => {
        const cursor = transport.getSession?.(chatId)?.lastEventId
        const stream = await transport.sendMessages({
          ...options,
          abortSignal: undefined,
        })
        const mode =
          options.trigger === "submit-message" &&
          rememberSubmit(transport, chatId, options.messages)
        if (abortSignal?.aborted) {
          await stream.cancel().catch(() => {})
          return stream
        }
        const prompt = options.messages.at(-1)
        if (
          !recovery ||
          options.trigger !== "submit-message" ||
          prompt?.role !== "user"
        )
          return stream
        const session = transport.getSession(chatId)
        if (mode === "drain") {
          await stream.cancel().catch(() => {})
          if (!current()) return stream
          if (session?.activeInputSeq === undefined)
            throw new ReplyUnconfirmed()
          transport.setSession(chatId, {
            ...session,
            lastEventId: cursor,
            isStreaming: true,
          })
          const next = await reconnect(transport, options, recovery)
          if (!next) throw new ReplyUnconfirmed()
          return next
        }
        // A settled response can race the initial live reader too.
        const active = await openActive(transport, options, current, stream)
        if (!active) throw new ReplyUnconfirmed()
        return recoverReply(
          active,
          transport,
          chatId,
          prompt.id,
          current,
          recovery,
          session?.activeInputSeq,
          mode === "snapshot"
        )
      }) as ReturnType<ChatTransport<ChatUIMessage>["sendMessages"]>
    },
    reconnectToStream: (options) =>
      writes.has(options.chatId)
        ? Promise.resolve(null)
        : (reconnect(transport, options, recovery) as ReturnType<
            ChatTransport<ChatUIMessage>["reconnectToStream"]
          >),
  }
}

// stopGeneration acknowledges the input append, not worker cancellation.
// A Stop received during the SDK's preload wait can be dropped. Never
// replay it later, when a different turn may already be running.
export async function requestChatStop(
  transport: Pick<TriggerChatTransport, "stopGeneration"> &
    Partial<Pick<TriggerChatTransport, "getSession">>,
  chatId: string,
  queued: boolean
) {
  claimReader(transport, chatId)
  clearGate(transport, chatId)
  const accepted = await write(chatId, async () => {
    rememberStop(transport, chatId)
    let ok = false
    try {
      ok = await transport.stopGeneration(chatId)
      return ok
    } finally {
      if (!ok) rejectedStop(transport, chatId)
    }
  }).catch(() => false)
  if (!accepted)
    return {
      type: "error" as const,
      title: "Couldn't send Stop",
      description: "The bot may still reply. Reopen the chat to check.",
    }
  if (queued)
    return {
      type: "info" as const,
      title: "Stop requested",
      description: "The bot may still reply if it hadn't started yet.",
    }
}
