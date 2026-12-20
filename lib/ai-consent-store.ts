import { createClerkClient } from "@clerk/backend"
import * as Sentry from "@sentry/node"

import {
  AI_CONSENT_METADATA_KEY,
  allowsAnthropic,
  consentVersionOf,
} from "@/lib/ai-consent"

// Not @clerk/nextjs: the Trigger.dev chat agent reads this too
const clerk = createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY })

// Each turn or scan checks Clerk once. A cached grant could survive a
// withdrawal on another server, or a read that finished after the withdrawal.
export async function anthropicAllowed(
  userId: string,
  readUser: (id: string) => Promise<{ privateMetadata: unknown }> = (id) =>
    clerk.users.getUser(id)
) {
  if (!process.env.ANTHROPIC_API_KEY?.trim()) return false
  try {
    const { privateMetadata } = await readUser(userId)
    return allowsAnthropic(consentVersionOf(privateMetadata))
  } catch (error) {
    Sentry.logger.warn("AI permission unreadable; using Neon AI Gateway", {
      "error.type": error instanceof Error ? error.name : "UnknownError",
    })
    return false
  }
}

// null clears it: Clerk's metadata merge removes a key set to null
export async function saveAIConsentVersion(
  userId: string,
  version: number | null
) {
  await clerk.users.updateUserMetadata(userId, {
    privateMetadata: { [AI_CONSENT_METADATA_KEY]: version },
  })
}
