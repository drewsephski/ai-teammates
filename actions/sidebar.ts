"use server"

import { auth } from "@clerk/nextjs/server"
import { revalidatePath } from "next/cache"

import * as service from "@/services/chats"

async function owner() {
  const { isAuthenticated, userId } = await auth()
  if (!isAuthenticated) throw new Error("Unauthorized")
  return userId
}

export async function setGroupPinned(chatId: string, pinned: boolean) {
  await service.setGroupPinned(await owner(), chatId, pinned)
  revalidatePath("/", "layout")
}

export async function reorderPinnedGroups(chatIds: string[]) {
  await service.reorderPinnedGroups(await owner(), chatIds)
  revalidatePath("/", "layout")
}

export async function reorderSidebarConversations(chatIds: string[]) {
  await service.reorderSidebarConversations(await owner(), chatIds)
  revalidatePath("/", "layout")
}
