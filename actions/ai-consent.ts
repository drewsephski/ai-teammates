"use server"

import { auth } from "@clerk/nextjs/server"
import { revalidatePath } from "next/cache"

import type { AIConsent } from "@/lib/ai-consent"
import * as service from "@/services/ai-consent"

export async function recordAIConsent(input: AIConsent) {
  const { isAuthenticated, userId } = await auth()
  if (!isAuthenticated) throw new Error("Unauthorized")
  const saved = await service.recordAIConsent(userId, input)
  revalidatePath("/usage")
  return saved
}
