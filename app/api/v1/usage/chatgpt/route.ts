import { revalidatePath } from "next/cache"

import { apiRoute, readJson } from "@/lib/api"
import {
  disconnectChatGPT,
  listChatGPTModels,
  saveChatGPTPreference,
} from "@/services/chatgpt"

export const GET = apiRoute(async ({ userId }) => listChatGPTModels(userId))

export const PUT = apiRoute(async ({ userId }, request) => {
  const result = await saveChatGPTPreference(userId, await readJson(request))
  revalidatePath("/", "layout")
  return result
})

export const DELETE = apiRoute(async ({ userId }) => {
  const result = await disconnectChatGPT(userId)
  revalidatePath("/", "layout")
  return result
})
