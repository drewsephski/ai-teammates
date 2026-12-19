"use server"

import { auth } from "@clerk/nextjs/server"
import { revalidatePath } from "next/cache"

import type { ChatGPTPreference } from "@/db/schema"
import * as chatGPT from "@/services/chatgpt"

async function caller() {
  const { isAuthenticated, userId } = await auth()
  if (!isAuthenticated) throw new Error("Unauthorized")
  return userId
}

export async function listChatGPTModels() {
  return chatGPT.listChatGPTModels(await caller())
}

export async function saveChatGPTPreference(input: ChatGPTPreference) {
  const result = await chatGPT.saveChatGPTPreference(await caller(), input)
  revalidatePath("/", "layout")
  return result
}

export async function disconnectChatGPTPlan() {
  const result = await chatGPT.disconnectChatGPT(await caller())
  revalidatePath("/", "layout")
  return result
}
