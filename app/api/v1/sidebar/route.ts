import { revalidatePath } from "next/cache"
import { z } from "zod"

import { apiRoute, readJson } from "@/lib/api"
import { publicBot, publicChat } from "@/lib/api-shapes"
import { pinnedBotOrderSchema } from "@/lib/pinned-bot-order"
import {
  groupPinSchema,
  sidebarOrderSchema,
  sidebarSections,
  splitGroupPins,
} from "@/lib/sidebar-order"
import { listBots, reorderPinnedBots } from "@/services/bots"
import {
  getSidebarPreferences,
  listChats,
  reorderPinnedGroups,
  reorderSidebarConversations,
  setGroupPinned,
} from "@/services/chats"

// The web sidebar's sections: pinned bot tiles, then ordered conversations
export const GET = apiRoute(async ({ userId }) => {
  const [chats, bots, prefs] = await Promise.all([
    listChats(userId),
    listBots(userId),
    getSidebarPreferences(userId),
  ])
  const { pinned, conversations } = sidebarSections(
    chats,
    bots,
    prefs.conversationOrder
  )
  const { groups } = splitGroupPins(conversations, prefs.pinnedGroupIds)
  return {
    pinned: pinned.map(({ bot, chat, chatIds }) => ({
      bot: publicBot(bot),
      chatId: chat.id,
      chatIds,
    })),
    // Keep every group in conversations for builds without group pinning.
    pinnedGroupIds: groups.map((group) => group.id),
    conversations: conversations.map(publicChat),
  }
})

const orderSchema = z
  .object({
    pinnedBotIds: pinnedBotOrderSchema.optional(),
    pinnedGroupIds: sidebarOrderSchema.optional(),
    conversationIds: sidebarOrderSchema.optional(),
  })
  .refine(
    (body) => body.pinnedBotIds || body.pinnedGroupIds || body.conversationIds,
    "Send pinnedBotIds, pinnedGroupIds or conversationIds."
  )

// Saves a new order for either section, like dragging in the web sidebar
export const PUT = apiRoute(async ({ userId }, request) => {
  const body = orderSchema.parse(await readJson(request))
  if (body.pinnedBotIds) await reorderPinnedBots(userId, body.pinnedBotIds)
  if (body.pinnedGroupIds)
    await reorderPinnedGroups(userId, body.pinnedGroupIds)
  if (body.conversationIds)
    await reorderSidebarConversations(userId, body.conversationIds)
  revalidatePath("/", "layout")
  return { ok: true }
})

export const PATCH = apiRoute(async ({ userId }, request) => {
  const { chatId, pinned } = groupPinSchema.parse(await readJson(request))
  await setGroupPinned(userId, chatId, pinned)
  revalidatePath("/", "layout")
  return { ok: true }
})
