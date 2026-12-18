"use server"

import { auth, currentUser } from "@clerk/nextjs/server"
import { cookies } from "next/headers"
import { after } from "next/server"
import { revalidatePath } from "next/cache"

import type { GiftCreateInput } from "@/db/schema"
import type { GiftRoutineChoice } from "@/lib/gift-policy"
import { giftCookie, giftRequestToken } from "@/lib/gift-links"
import { isAdminUser } from "@/lib/admin-policy"
import * as service from "@/services/gifts"

// The claim is web-only on purpose; see services/gifts.ts
export async function claimGift(
  token: string,
  routineChoice?: GiftRoutineChoice
): Promise<service.ClaimGiftResult> {
  const { isAuthenticated, userId } = await auth()
  if (!isAuthenticated) throw new Error("Unauthorized")
  const signed = giftRequestToken(
    token,
    (await cookies()).get(giftCookie)?.value
  )
  const result = await service.claimGift(userId, signed, {
    routineChoice,
    verifiedEmails: async () =>
      ((await currentUser())?.emailAddresses ?? [])
        .filter((email) => email.verification?.status === "verified")
        .map((email) => email.emailAddress),
    afterResponse: after,
  })
  // The gift's bots appear in the sidebar, and the plan changes everywhere
  if (result.ok) revalidatePath("/", "layout")
  return result
}

// Admin actions answer "Not found" to everyone else, like the page does
async function adminId() {
  const { isAuthenticated, userId } = await auth()
  if (!isAuthenticated) throw new Error("Unauthorized")
  if (!isAdminUser(await currentUser())) throw new Error("Not found")
  return userId
}

export async function createGift(input: GiftCreateInput) {
  const gift = await service.createGift(await adminId(), input)
  revalidatePath("/admin/gifts")
  return gift
}

export async function revokeGift(giftId: string) {
  await adminId()
  await service.revokeGift(giftId)
  revalidatePath("/admin/gifts")
}
