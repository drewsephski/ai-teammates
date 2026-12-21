import { formatDistanceToNowStrict } from "date-fns"
import {
  ActivityIcon,
  BrainIcon,
  GaugeIcon,
  LayoutGridIcon,
  CreditCardIcon,
} from "lucide-react"

import { ChatAvatar } from "@/components/chat-avatar"
import { ChatMenuButton } from "@/components/chat-menu-button"
import { reorderPinnedBots } from "@/actions/bot"
import {
  SidebarReorderableItems,
  SidebarReorderScrollArea,
} from "@/components/sidebar-reorderable-items"
import {
  reorderPinnedGroups,
  reorderSidebarConversations,
} from "@/actions/sidebar"
import { getSidebarPreferences } from "@/queries/sidebar"
import { sidebarSections, splitGroupPins } from "@/lib/sidebar-order"
import { CreateMenu } from "@/components/create-menu"
import { ConnectorMarketplace } from "@/components/connector-marketplace"
import { AppDownloadDialog } from "@/components/app-download-dialog"
import { GroupChatAvatar } from "@/components/group-chat-avatar"
import { SnowToggle } from "@/components/snowfall"
import { SearchCommand, SearchCommandItem } from "@/components/search-command"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuItem,
  SidebarRail,
} from "@/components/ui/sidebar"
import { UserMenu } from "@/components/user-menu"
import { KraftyWordmark } from "@/components/krafty-wordmark"
import { SidebarNavLink } from "@/components/sidebar-nav-link"
import { getBots, getChats, type ChatWithBots } from "@/queries/bots"
import { getPendingApprovalCount } from "@/queries/activity"
import { chatPreview } from "@/lib/chat-preview"
import { chatSearchContent } from "@/lib/chat-search"
import { androidApkUrl } from "@/lib/app-download"

// A group shows its bots together, a direct chat shows its one bot
function SidebarChatAvatar({
  chat,
  tile,
}: {
  chat: ChatWithBots
  tile?: boolean
}) {
  return chat.kind === "group" ? (
    <GroupChatAvatar
      interactive
      seeds={chat.bots.map((bot) => bot.avatar)}
      identities={chat.bots.map((bot) => bot.id)}
      className={
        tile
          ? "size-12 group-data-[collapsible=icon]:size-4"
          : "group-data-[collapsible=icon]:size-4"
      }
    />
  ) : (
    <ChatAvatar
      interactive
      seed={chat.bots[0].avatar}
      identity={chat.bots[0].id}
      className="group-data-[collapsible=icon]:size-4"
    />
  )
}

export async function AppSidebar() {
  const [chats, bots, prefs, pendingApprovals] = await Promise.all([
    getChats(),
    getBots(),
    getSidebarPreferences(),
    getPendingApprovalCount(),
  ])
  const { pinned, conversations } = sidebarSections(
    chats,
    bots,
    prefs.conversationOrder
  )
  const { groups, remaining: unpinnedChats } = splitGroupPins(
    conversations,
    prefs.pinnedGroupIds
  )
  const choices = bots.map(({ id, name, avatar }) => ({ id, name, avatar }))
  const groupMenu = (chat: ChatWithBots, pinned: boolean) => ({
    members: chat.bots.map(({ id }) => ({ id })),
    bots: choices,
    pinned,
  })

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader className="gap-4 px-4 py-5">
        <div className="flex items-center justify-between gap-2 group-data-[collapsible=icon]:flex-col group-data-[collapsible=icon]:gap-1">
          <KraftyWordmark compact href="/workspace" />
          <CreateMenu bots={choices} />
        </div>
        <div className="flex gap-2 group-data-[collapsible=icon]:flex-col group-data-[collapsible=icon]:gap-1">
          <SearchCommand>
            {chats.map((chat) => {
              const { title, teammates, preview, keywords } =
                chatSearchContent(chat)
              return (
                <SearchCommandItem
                  key={chat.id}
                  href={`/chats/${chat.id}`}
                  value={chat.id}
                  keywords={keywords}
                >
                  <SidebarChatAvatar chat={chat} />
                  <div className="grid min-w-0 flex-1 gap-0.5">
                    <span className="truncate">{title}</span>
                    <span className="truncate text-xs text-muted-foreground">
                      {teammates}
                    </span>
                    {preview && (
                      <span className="truncate text-xs text-muted-foreground">
                        {preview}
                      </span>
                    )}
                  </div>
                </SearchCommandItem>
              )
            })}
          </SearchCommand>
          <SnowToggle />
        </div>
        <SidebarMenu className="gap-1">
          <SidebarMenuItem>
            <SidebarNavLink href="/workspace" label="Workspace">
              <LayoutGridIcon />
            </SidebarNavLink>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <SidebarNavLink href="/activity" label="Activity">
              <ActivityIcon />
            </SidebarNavLink>
            {pendingApprovals > 0 && (
              <SidebarMenuBadge
                className="top-2.5 rounded-full bg-sidebar-accent"
                aria-label={`${pendingApprovals} waiting for approval`}
              >
                {pendingApprovals}
              </SidebarMenuBadge>
            )}
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent className="overflow-hidden">
        <SidebarReorderScrollArea>
          {pinned.length > 0 && (
            <SidebarGroup aria-label="Pinned bots" className="px-3">
              <SidebarGroupContent className="@container">
                <SidebarReorderableItems
                  label="Pinned bots"
                  version={pinned
                    .map(({ bot }) => `${bot.id}:${bot.pinnedAt!.getTime()}`)
                    .join(",")}
                  saveOrder={reorderPinnedBots}
                  items={pinned.map(({ bot, chat, chatIds }) => ({
                    id: bot.id,
                    name: bot.name,
                    content: (
                      <ChatMenuButton
                        chatId={chat.id}
                        tooltip={bot.name}
                        bot={bot}
                        tile
                        activeChatIds={chatIds}
                      >
                        <ChatAvatar
                          seed={bot.avatar}
                          identity={bot.id}
                          interactive
                          className="size-12 group-data-[collapsible=icon]:size-4"
                        />
                        <span className="w-full truncate text-center text-xs font-medium group-data-[collapsible=icon]:hidden">
                          {bot.name}
                        </span>
                        {bot.setupComplete && (
                          <span className="max-w-full truncate rounded border border-sidebar-border px-1 text-[9px] text-muted-foreground group-data-[collapsible=icon]:hidden">
                            {bot.job}
                          </span>
                        )}
                      </ChatMenuButton>
                    ),
                  }))}
                />
              </SidebarGroupContent>
            </SidebarGroup>
          )}
          {groups.length > 0 && (
            <SidebarGroup aria-label="Pinned groups" className="px-3">
              <SidebarGroupContent className="@container">
                <SidebarReorderableItems
                  label="Pinned groups"
                  version={groups.map((chat) => chat.id).join(",")}
                  saveOrder={reorderPinnedGroups}
                  items={groups.map((chat) => {
                    const name = chat.name ?? "Group chat"
                    return {
                      id: chat.id,
                      name,
                      content: (
                        <ChatMenuButton
                          chatId={chat.id}
                          tooltip={name}
                          group={groupMenu(chat, true)}
                          tile
                        >
                          <SidebarChatAvatar chat={chat} tile />
                          <span className="w-full truncate text-center text-xs font-medium group-data-[collapsible=icon]:hidden">
                            {name}
                          </span>
                        </ChatMenuButton>
                      ),
                    }
                  })}
                />
              </SidebarGroupContent>
            </SidebarGroup>
          )}
          <SidebarGroup aria-label="Conversations" className="px-3">
            <SidebarGroupContent>
              <SidebarReorderableItems
                label="Conversations"
                layout="list"
                version={unpinnedChats.map((chat) => chat.id).join(",")}
                saveOrder={reorderSidebarConversations}
                items={unpinnedChats.map((chat) => ({
                  id: chat.id,
                  name: chat.name ?? chat.bots[0].name,
                  content: (
                    <ChatMenuButton
                      chatId={chat.id}
                      tooltip={chat.name ?? chat.bots[0].name}
                      {...(chat.kind === "direct"
                        ? { bot: chat.bots[0] }
                        : { group: groupMenu(chat, false) })}
                    >
                      <SidebarChatAvatar chat={chat} />
                      <div className="grid flex-1 text-left leading-tight">
                        <div className="flex items-baseline gap-2">
                          <span className="truncate font-medium">
                            {chat.name ?? chat.bots[0].name}
                          </span>
                          <time
                            dateTime={chat.lastMessageAt.toISOString()}
                            className="ml-auto shrink-0 text-xs text-muted-foreground"
                          >
                            {formatDistanceToNowStrict(chat.lastMessageAt)}
                          </time>
                        </div>
                        {chat.lastMessagePreview && (
                          <span className="truncate text-xs text-muted-foreground">
                            {chatPreview(chat.lastMessagePreview)}
                          </span>
                        )}
                      </div>
                    </ChatMenuButton>
                  ),
                }))}
              />
            </SidebarGroupContent>
          </SidebarGroup>
        </SidebarReorderScrollArea>
      </SidebarContent>
      <SidebarFooter className="border-t border-sidebar-border p-3">
        <SidebarMenu className="gap-1">
          <SidebarMenuItem>
            <ConnectorMarketplace />
          </SidebarMenuItem>
          <SidebarMenuItem>
            <SidebarNavLink href="/memory" label="Memory">
              <BrainIcon />
            </SidebarNavLink>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <SidebarNavLink href="/usage" label="Usage">
              <GaugeIcon />
            </SidebarNavLink>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <SidebarNavLink href="/pricing" label="Plans & billing">
              <CreditCardIcon />
            </SidebarNavLink>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <AppDownloadDialog
              androidAvailable={
                androidApkUrl(process.env.ANDROID_APK_URL) !== null
              }
            />
          </SidebarMenuItem>
          <SidebarMenuItem>
            <UserMenu />
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  )
}
