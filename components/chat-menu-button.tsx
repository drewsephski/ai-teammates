"use client"

import { useState } from "react"
import Link from "next/link"
import { useParams, useRouter } from "next/navigation"
import { PencilIcon, Trash2Icon, PinIcon, PinOffIcon } from "lucide-react"
import { setBotPinned } from "@/actions/bot"
import { setGroupPinned } from "@/actions/sidebar"
import { toast } from "@/components/ui/toast"
import { cn } from "@/lib/utils"

import { BotDeleteDialog } from "@/components/bot-delete-dialog"
import { BotDialog } from "@/components/bot-dialog"
import {
  GroupChatDialog,
  GroupChatDeleteDialog,
  type GroupChat,
  type GroupChatBot,
} from "@/components/group-chat-dialog"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import { SidebarMenuButton, useSidebar } from "@/components/ui/sidebar"
import type { Bot } from "@/db/schema"

type ChatTarget =
  | { bot: Bot; group?: never }
  | {
      bot?: never
      group: {
        members: GroupChat["bots"]
        bots: GroupChatBot[]
        pinned: boolean
      }
    }

// Children are rendered by the server so the avatars stay out of the client bundle
function ChatMenuButton({
  chatId,
  tooltip,
  children,
  bot,
  group,
  tile = false,
  activeChatIds,
}: ChatTarget & {
  chatId: string
  tooltip: string
  children: React.ReactNode
  tile?: boolean
  activeChatIds?: string[]
}) {
  const params = useParams<{ chatId?: string }>()
  const router = useRouter()
  const [editOpen, setEditOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const isActive =
    params.chatId === chatId || !!activeChatIds?.includes(params.chatId ?? "")
  const [pinPending, setPinPending] = useState(false)
  const { isMobile, setOpenMobile } = useSidebar()

  const button = (
    <SidebarMenuButton
      size="lg"
      tooltip={tooltip}
      isActive={isActive}
      className={cn(
        "h-12 gap-2 rounded-xl px-2",
        tile && "h-auto flex-col gap-1 py-3 text-center"
      )}
      onClick={() => {
        if (isMobile) setOpenMobile(false)
      }}
      render={
        <Link
          href={`/chats/${chatId}`}
          aria-current={isActive ? "page" : undefined}
        />
      }
    >
      {children}
    </SidebarMenuButton>
  )

  const pinned = bot ? !!bot.pinnedAt : group.pinned
  const chat = group && { id: chatId, name: tooltip, bots: group.members }

  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger render={button} />
        <ContextMenuContent>
          <ContextMenuGroup>
            <ContextMenuItem
              disabled={pinPending}
              onClick={async () => {
                setPinPending(true)
                try {
                  if (bot) await setBotPinned(bot.id, !pinned)
                  else await setGroupPinned(chatId, !pinned)
                  router.refresh()
                } catch {
                  toast.add({
                    type: "error",
                    title: bot
                      ? "Couldn't update your pinned bots"
                      : "Couldn't update your pinned groups",
                    description: "Try again.",
                  })
                } finally {
                  setPinPending(false)
                }
              }}
            >
              {pinned ? <PinOffIcon /> : <PinIcon />}
              {pinned ? "Unpin" : "Pin"}
            </ContextMenuItem>
            <ContextMenuItem
              onClick={() => {
                if (bot && !bot.setupComplete) router.push(`/chats/${chatId}`)
                else setEditOpen(true)
              }}
            >
              <PencilIcon />
              {group
                ? "Edit group"
                : bot.setupComplete
                  ? "Edit bot"
                  : "Configure in chat"}
            </ContextMenuItem>
          </ContextMenuGroup>
          <ContextMenuSeparator />
          <ContextMenuGroup>
            <ContextMenuItem
              variant="destructive"
              onClick={() => setDeleteOpen(true)}
            >
              <Trash2Icon />
              {group ? "Delete group" : "Delete bot"}
            </ContextMenuItem>
          </ContextMenuGroup>
        </ContextMenuContent>
      </ContextMenu>
      {group && chat && (
        <>
          <GroupChatDialog
            chat={chat}
            bots={group.bots}
            open={editOpen}
            onOpenChange={setEditOpen}
          />
          <GroupChatDeleteDialog
            chat={chat}
            open={deleteOpen}
            onOpenChange={setDeleteOpen}
          />
        </>
      )}
      {bot && (
        <>
          <BotDialog bot={bot} open={editOpen} onOpenChange={setEditOpen} />
          <BotDeleteDialog
            bot={bot}
            open={deleteOpen}
            onOpenChange={setDeleteOpen}
            onDeleted={() => {
              if (isActive) router.push("/workspace")
            }}
          />
        </>
      )}
    </>
  )
}

export { ChatMenuButton }
