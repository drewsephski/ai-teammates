import { z } from "zod"

export const PRIVATE_ENTRY_DISABLED =
  "Private sign-in is temporarily unavailable."
export const PRIVATE_BUSY =
  "Private sign-in is active. Finish or cancel it in Computer."
export const PRIVATE_FAILED =
  "Couldn't secure the computer. Reopen private sign-in and try again."
export const PRIVATE_UNAVAILABLE =
  "This computer needs the private sign-in browser update."
export const PRIVATE_STALE = "This sign-in changed. Reopen it from Computer."

// The browser, gateway, worker and physical-device privacy checks must pass
// before opening new sessions. The hold remains recoverable while entry is off.
export const PRIVATE_SIGN_IN_ENTRY_ENABLED = false

export function assertPrivateSignInEntryEnabled(
  enabled: boolean = PRIVATE_SIGN_IN_ENTRY_ENABLED
) {
  if (!enabled) throw new Error(PRIVATE_ENTRY_DISABLED)
}

// IDs only. No URL, credentials, user-entered text or secrets in this row.
// viewer rotates on every reconnect. A ticket can only claim it once.
export type PrivateAuth = {
  chatId: string
  viewerChatId: string
  questionId: string | null
  viewer: string
  claimed: boolean
}

const viewer = z.uuid()
export const privateRequest = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("status") }),
  z.strictObject({
    action: z.literal("start"),
    questionId: z.string().min(1).max(256).optional(),
  }),
  z.strictObject({ action: z.literal("reconnect"), viewer }),
  z.strictObject({ action: z.literal("site"), viewer }),
  z.strictObject({ action: z.literal("settings"), viewer }),
  z.strictObject({
    action: z.literal("finish"),
    viewer,
    outcome: z.enum(["continue", "cancel"]),
  }),
])
export type PrivateRequest = z.infer<typeof privateRequest>

export type PrivateResult = {
  viewer?: string
  url?: string
  hostname?: string | null
  settings?: boolean
  finished?: boolean
}

export function verifiedHost(value: string) {
  const host = value.trim().toLowerCase()
  return host.length <= 253 &&
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host)
    ? host
    : null
}

// Browser URLs returned to the model have no userinfo, query or fragment.
export function publicPage(value: string | null) {
  if (!value) return null
  try {
    const url = new URL(value)
    return ["http:", "https:"].includes(url.protocol)
      ? url.origin + url.pathname
      : null
  } catch {
    return null
  }
}

// Defense in depth for ordinary readings outside the private interval.
// Strip callback metadata echoed in labels and titles too. Free-form page
// content can contain arbitrary data, so this never substitutes for the hold.
export function screenText(text: string) {
  return text
    .replace(/https?:\/\/[^\s"<>]+/gi, (url) => publicPage(url) ?? "[website]")
    .replace(
      /\b(?:verification code|security code|one[- ]time (?:code|password)|otp|mfa code)\s*(?:is|:|=)?\s*\d(?:[ -]?\d){3,9}\b/gi,
      "[verification code]"
    )
}
