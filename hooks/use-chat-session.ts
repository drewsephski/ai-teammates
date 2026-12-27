"use client"

import { withHandoff } from "@/lib/turn-handoff"
import { waitForChatWrites } from "@/lib/chat-transport"
import { useEffect, useState } from "react"
import type { TriggerChatTransport } from "@trigger.dev/sdk/chat"
import type { ChatUIMessage } from "@/lib/sandbox-tools"

type Transcript = {
  messages: ChatUIMessage[]
  emptyGroup?: boolean
  stoppedInputSeq?: number
  pendingInputSeq?: number
  setupStopped?: boolean
  waitingForConnection?: boolean
  cursors?: { lastOutEventId?: string; lastInEventId?: string }
}

// The transcript and its cursor must be restored together on every visit.
// A reused transport may have read past the saved transcript before navigation.
export function useChatSession({
  chatId,
  transport,
  loadTranscript,
  attempt,
}: {
  chatId: string
  transport: TriggerChatTransport
  loadTranscript: (params: { chatId: string }) => Promise<Transcript>
  attempt: number
}) {
  const [state, setState] = useState<{
    chatId: string
    attempt: number
    messages?: ChatUIMessage[]
    setupStopped?: boolean
    error?: Error
  }>()

  const active = state?.chatId === chatId && state.attempt === attempt
  // Reset before children render, including a rapid A → B → A return.
  if (!active) setState({ chatId, attempt })

  useEffect(() => {
    let current = true
    waitForChatWrites(chatId)
      .then(async () => {
        if (!current) return
        const [, loaded] = await Promise.all([
          transport.preload(chatId),
          loadTranscript({ chatId }),
        ])
        if (!current) return
        const transcript = withHandoff(transport, chatId, loaded)
        const session = transport.getSession(chatId)
        if (!session) throw new Error("Chat session unavailable")
        // A new group and setup's saved connection cards have no turn
        // to resume. A first send or a verified callback starts the stream.
        transport.setSession(chatId, {
          publicAccessToken: session.publicAccessToken,
          lastEventId: transcript.cursors?.lastOutEventId,
          ...((transcript.emptyGroup ||
            transcript.waitingForConnection ||
            transcript.setupStopped) && {
            isStreaming: false,
          }),
          // The sequence filters older turn boundaries. The streaming flag
          // independently enables SDK resubscription after an early EOF.
          ...(transcript.pendingInputSeq !== undefined && {
            activeInputSeq: transcript.pendingInputSeq,
            isStreaming: true,
          }),
        })
        setState({
          chatId,
          attempt,
          messages: transcript.messages,
          setupStopped: transcript.setupStopped,
        })
      })
      .catch((cause: unknown) => {
        if (current)
          setState({
            chatId,
            attempt,
            error: cause instanceof Error ? cause : new Error(String(cause)),
          })
      })
    return () => {
      current = false
    }
  }, [chatId, transport, loadTranscript, attempt])

  return {
    messages: active ? (state.messages ?? []) : [],
    setupStopped: active && state.setupStopped,
    isLoading: !active || (!state.messages && !state.error),
    error: active ? state.error : undefined,
  }
}
