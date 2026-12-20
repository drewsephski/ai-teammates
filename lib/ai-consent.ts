import { z } from "zod"

// The mobile app's AI permission screen is versioned (krafty-mobile
// src/lib/ai-consent.ts, AI_CONSENT_VERSION). Version 3 is the first that
// names Anthropic; versions 1 and 2 disclosed only Neon's AI gateway. So
// app-funded calls reach Anthropic only for an account that accepted v3 or
// later, recorded server-side. Everyone else goes straight to the gateway.
export const ANTHROPIC_CONSENT_VERSION = 3

// What the app reports after the person allows (the version they accepted)
// or withdraws (null) AI processing
export const aiConsentSchema = z.object({
  version: z.number().int().min(1).max(1000).nullable(),
})
export type AIConsent = z.infer<typeof aiConsentSchema>

// The key in the Clerk user's privateMetadata. Private metadata is readable
// and writable only with the secret key, so a client can't set it itself.
export const AI_CONSENT_METADATA_KEY = "aiConsentVersion"

export function consentVersionOf(metadata: unknown): number | null {
  if (!metadata || typeof metadata !== "object") return null
  const version = (metadata as Record<string, unknown>)[AI_CONSENT_METADATA_KEY]
  return typeof version === "number" && Number.isInteger(version) && version > 0
    ? version
    : null
}

export function allowsAnthropic(version: number | null | undefined) {
  return typeof version === "number" && version >= ANTHROPIC_CONSENT_VERSION
}
