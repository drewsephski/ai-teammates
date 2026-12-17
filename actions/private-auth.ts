"use server"
import { auth } from "@clerk/nextjs/server"
import {
  PRIVATE_FAILED,
  PRIVATE_BUSY,
  PRIVATE_STALE,
  PRIVATE_UNAVAILABLE,
  type PrivateRequest,
} from "@/lib/private-auth-policy"

export async function privateSignIn(chatId: string, request: PrivateRequest) {
  const { userId } = await auth()
  if (!userId) throw new Error("Unauthorized")
  try {
    const { websiteAuth } = await import("@/services/private-auth")
    return {
      ok: true as const,
      result: await websiteAuth(userId, chatId, request),
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : ""
    return {
      ok: false as const,
      message: [
        PRIVATE_BUSY,
        PRIVATE_STALE,
        PRIVATE_UNAVAILABLE,
        "Usage limit reached",
      ].includes(message)
        ? message
        : PRIVATE_FAILED,
    }
  }
}
