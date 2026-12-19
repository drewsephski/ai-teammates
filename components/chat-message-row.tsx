"use client"

import { memo, type ReactNode } from "react"
import { isToolUIPart } from "ai"
import { UsersRoundIcon } from "lucide-react"

import {
  Message,
  MessageContent,
  MessageResponse,
} from "@/components/ai-elements/message"
import { ChatAvatar } from "@/components/chat-avatar"
import { ChatMessageActions } from "@/components/chat-message-actions"
import { ToolCall } from "@/components/chat-tool-call"
import { Badge } from "@/components/ui/badge"
import type { Bot } from "@/db/schema"
import { chatAuthorSections, type ChatActivity } from "@/lib/chat-activity"
import { sectionText } from "@/lib/chat-export"
import type { ChatUIMessage } from "@/lib/sandbox-tools"
import { turnUsageNote } from "@/lib/turn-spend"
import { cn } from "@/lib/utils"

export type ChatBot = Pick<Bot, "id" | "name" | "avatar">

export type RenderPrompt = (
  part: Extract<
    ChatUIMessage["parts"][number],
    { type: "tool-askUser" | "tool-requestSecret" }
  >,
  message: ChatUIMessage,
  author?: ChatBot
) => ReactNode

// The streaming SDK replaces the changed message and retains the other objects.
// Keep row-specific state on just the affected rows so history can skip renders.
export const ChatMessageRow = memo(function ChatMessageRow({
  message,
  bots,
  identities,
  mentionBots,
  fallbackBotId,
  activity,
  streaming,
  seen,
  confirmApproval,
  renderPrompt,
}: {
  message: ChatUIMessage
  bots: readonly ChatBot[]
  identities: readonly ChatBot[]
  mentionBots: readonly ChatBot[]
  fallbackBotId?: string
  activity?: ChatActivity
  streaming: boolean
  seen: boolean
  confirmApproval: (inputSeq?: number) => void
  renderPrompt?: RenderPrompt
}) {
  // The bot a group chat's message was sent to
  const addressee =
    message.role === "user"
      ? bots.find((bot) => bot.id === message.metadata?.botId)
      : undefined

  return chatAuthorSections(message, fallbackBotId).map(
    ({ botId: authorId, parts }, i) => {
      const contribution = parts.some(
        (part) =>
          part.type === "tool-consultTeammate" &&
          part.state === "output-available"
      )
      const author =
        message.role === "assistant"
          ? identities.find((bot) => bot.id === authorId)
          : undefined
      const current =
        activity?.sectionIndex === i && activity.botId === author?.id
      const renderedParts = parts.map((part, j) => {
        if (part.type === "text") {
          if (!part.text.trim()) return null
          return (
            <MessageResponse
              key={`${message.id}-${i}-${j}`}
              // Flows the first paragraph inline, right after the tag
              className={cn(
                message.role === "assistant" &&
                  "rounded-xl bg-muted/30 px-3 py-2",
                addressee && j === 0
                  ? "inline [&>p:first-child]:inline"
                  : message.role === "assistant" && j > 0
                    ? "mt-2"
                    : undefined
              )}
            >
              {message.role === "user"
                ? (message.metadata?.displayPrompt ?? part.text)
                : part.text}
            </MessageResponse>
          )
        }
        if (part.type === "tool-askUser" || part.type === "tool-requestSecret")
          return renderPrompt?.(part, message, author)
        if (part.type !== "dynamic-tool" && isToolUIPart(part)) {
          return (
            <ToolCall
              key={part.toolCallId}
              part={part}
              onResume={confirmApproval}
            />
          )
        }
        return null
      })

      const usagePart = parts.findLast((part) => part.type === "data-turnUsage")
      const usage =
        usagePart?.type === "data-turnUsage" ? usagePart.data : undefined
      const usageNote = usage && turnUsageNote(usage)
      if (!renderedParts.some(Boolean) && !usageNote) return null
      // A reply still streaming in isn't ready to copy
      const copyText =
        message.role === "assistant" && !streaming ? sectionText(parts) : ""

      return (
        <Message
          from={message.role}
          key={`${message.id}-${i}`}
          className={
            author || contribution ? "flex-row items-start" : undefined
          }
        >
          {author && (
            <ChatAvatar
              seed={author.avatar}
              identity={author.id}
              state={current ? activity.state : "idle"}
              className="mt-1 size-6"
            />
          )}
          {!author && contribution && (
            <UsersRoundIcon
              aria-hidden="true"
              className="mt-1 size-6 shrink-0 text-muted-foreground"
            />
          )}
          <MessageContent
            className={
              message.role === "assistant" ? "w-full gap-2" : undefined
            }
          >
            {author && !contribution && (
              <span className="sr-only">{author.name}</span>
            )}
            {message.role === "user" && message.metadata?.mentions?.length ? (
              <div className="flex flex-wrap gap-1">
                {[
                  ...new Set(
                    message.metadata.mentions.map((mention) => mention.botId)
                  ),
                ].map((id) => {
                  const tagged = mentionBots.find((bot) => bot.id === id)
                  return (
                    <Badge key={id} variant="outline" className="max-w-48">
                      <span className="truncate">
                        @{tagged?.name ?? "Deleted teammate"}
                      </span>
                    </Badge>
                  )
                })}
              </div>
            ) : null}
            {addressee ? (
              // One block, so the tag and the text share a line and the text wraps under it
              <div>
                <Badge
                  variant="outline"
                  className="mr-1.5 max-w-40 pl-1 align-top"
                >
                  <ChatAvatar seed={addressee.avatar} className="size-3.5" />
                  <span className="truncate">{addressee.name}</span>
                </Badge>
                {renderedParts}
              </div>
            ) : (
              renderedParts
            )}
            {usageNote && (
              <p
                data-slot="chat-turn-note"
                className="text-xs text-muted-foreground"
              >
                {usageNote}
              </p>
            )}
            <ChatMessageActions text={copyText} usage={usage} />
          </MessageContent>
          {message.role === "user" && seen && (
            <span
              className="pr-1 text-right text-[11px] leading-none text-muted-foreground"
              aria-live="polite"
            >
              Seen
            </span>
          )}
        </Message>
      )
    }
  )
})
