"use client"

import { useEffect, useMemo } from "react"
import type { TriggerChatTransport } from "@trigger.dev/sdk/chat"
import { readerOwner } from "@/lib/reply-recovery"
import type { ChatUIMessage } from "@/lib/sandbox-tools"

export function useResumeChatStream({
  chatId,
  initialMessages,
  resumeStream,
  setup,
  transport,
}: {
  chatId: string
  initialMessages: ChatUIMessage[]
  resumeStream: () => Promise<void>
  setup: boolean
  transport: TriggerChatTransport
}) {
  // Snapshot before a fast first Send can take ownership. A late mount
  // resume would otherwise supersede that reader even if the SDK refuses
  // the duplicate subscription. Stop and explicit resumes win too.
  const owner = useMemo(
    () => readerOwner(transport, chatId),
    [transport, chatId]
  )
  useEffect(() => {
    // Strict Mode cleanup must run before opening the subscription.
    const timer = setTimeout(() => {
      if (readerOwner(transport, chatId) !== owner) return
      const session = transport.getSession(chatId)
      if (session?.isStreaming === false) return
      if (
        setup &&
        session &&
        !initialMessages.some((message) => message.role === "assistant")
      )
        transport.setSession(chatId, {
          ...session,
          isStreaming: true,
          // The greeting's turn-complete must not close a queued reply.
          activeInputSeq: session.activeInputSeq ?? 0,
        })
      void resumeStream()
    }, 0)
    return () => clearTimeout(timer)
  }, [chatId, initialMessages, owner, resumeStream, setup, transport])
}
