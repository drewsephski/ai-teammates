import { z } from "zod"

import {
  giftScheduleSchema,
  resolveOnceInstant,
  routinePrompt,
  routineTitle,
  timeZoneSchema,
} from "@/lib/routine-policy"
import { planLimits } from "@/lib/billing-policy"
import type { AccountPlan } from "@/lib/plan-cache"

// Gifts of Pro: the rules, with no database, Clerk or Next.js import, so
// db/schema.ts (and the browser) can use the form fields. See db/schema.ts
// `gifts` for the record and services/gifts.ts for the flow.

export const GIFT_MAX_MONTHS = 12
export const GIFT_MAX_BOTS = planLimits.paid.bots
export const GIFT_MAX_AI_DOLLARS = 100
export const GIFT_MAX_COMPUTER_HOURS = 200
export const GIFT_MAX_LINK_DAYS = 365

// Pro's own monthly allowances, the form's defaults
export const giftDefaults = {
  months: 3,
  aiDollars: planLimits.paid.ai / 1_000_000,
  computerHours: planLimits.paid.sandbox / 3600,
  linkDays: 90,
}

// Gifts can schedule recurring days, never connected-account triggers.
const giftRoutineSchema = z.object({
  title: routineTitle,
  prompt: routinePrompt,
  schedule: giftScheduleSchema,
})
export type GiftRoutine = z.infer<typeof giftRoutineSchema>

export const giftRoutineChoiceSchema = z.object({
  timezone: timeZoneSchema,
  enabled: z.boolean(),
})
export type GiftRoutineChoice = z.infer<typeof giftRoutineChoiceSchema>

// The recipient gets the final local date, never the questions themselves.
export function giftRoutineAvailability(
  { lastDate, time }: { lastDate?: string; time: string },
  timezone: string,
  now: Date
) {
  if (!lastDate) return { upcoming: true, lastRun: null }
  const lastRun = resolveOnceInstant(`${lastDate}T${time}`, timezone)
  return { upcoming: !!lastRun && lastRun > now, lastRun }
}

// A bot made in the claimer's account, resolved when the gift is made so a
// later change to the starting roles can't change what the card promised
export type GiftStarterBot = {
  name: string
  job: string
  instructions: string | null
  avatar: string
  /** The starting role's first proposal, for the bot's greeting */
  brief?: string
  routine?: GiftRoutine
}

const emailField = z
  .string()
  .trim()
  .toLowerCase()
  .max(254, "Keep it under 254 characters.")
  .refine(
    (value) => value === "" || z.email().safeParse(value).success,
    "Enter a valid email, or leave it empty."
  )

export const giftBotFields = z.object({
  // A starting role's id (lib/bot-templates.ts), or "" for a custom bot
  roleId: z.string().max(64),
  name: z
    .string()
    .trim()
    .min(1, "Give the bot a name.")
    .max(50, "Keep it under 50 characters."),
  job: z
    .string()
    .trim()
    .min(1, "Say what the bot does.")
    .max(100, "Keep it under 100 characters."),
  routine: giftRoutineSchema.optional(),
  note: z.string().trim().max(500, "Keep it under 500 characters."),
})

export type GiftBotInput = z.infer<typeof giftBotFields>

export const giftFormFields = {
  recipientName: z
    .string()
    .trim()
    .min(1, "Add the recipient's name.")
    .max(60, "Keep it under 60 characters."),
  recipientEmail: emailField.nullish(),
  senderName: z
    .string()
    .trim()
    .min(1, "Say who the gift is from.")
    .max(60, "Keep it under 60 characters."),
  message: z
    .string()
    .trim()
    .min(1, "Write a short message.")
    .max(600, "Keep it under 600 characters."),
  months: z
    .number("Choose how many months.")
    .int("Choose a whole number of months.")
    .min(1, "Choose at least one month.")
    .max(GIFT_MAX_MONTHS, `Choose up to ${GIFT_MAX_MONTHS} months.`),
  aiDollars: z
    .number("Enter an AI allowance.")
    .min(1, "Give at least $1 a month.")
    .max(GIFT_MAX_AI_DOLLARS, `Keep it at $${GIFT_MAX_AI_DOLLARS} or less.`),
  computerHours: z
    .number("Enter the computer hours.")
    .min(0, "Hours can't be negative.")
    .max(
      GIFT_MAX_COMPUTER_HOURS,
      `Keep it at ${GIFT_MAX_COMPUTER_HOURS} hours or less.`
    ),
  linkDays: z
    .number("Choose how long the link works.")
    .int("Choose a whole number of days.")
    .min(1, "Keep the link open at least a day.")
    .max(GIFT_MAX_LINK_DAYS, `Keep it to ${GIFT_MAX_LINK_DAYS} days or less.`),
  bots: z
    .array(giftBotFields)
    .max(GIFT_MAX_BOTS, `Add up to ${GIFT_MAX_BOTS} bots.`),
}

// The instructions a gifted bot gets: its role's, plus the giver's note
export function giftBotInstructions(
  roleInstructions: string | null | undefined,
  note: string,
  recipientName: string
) {
  const parts = [roleInstructions?.trim()]
  if (note.trim())
    parts.push(
      `${recipientName} received you as a gift. The person who set you up shared this about them: ${note.trim()}`
    )
  const text = parts.filter(Boolean).join("\n\n")
  return text ? text.slice(0, 4000) : null
}

type GiftState = {
  expiresAt: Date
  revokedAt: Date | null
  claimedBy: string | null
  endsAt?: Date | null
}

export type GiftStatus = "available" | "claimed" | "expired" | "revoked"

export function giftStatus(gift: GiftState, now = Date.now()): GiftStatus {
  if (gift.revokedAt) return "revoked"
  if (gift.claimedBy) return "claimed"
  if (gift.expiresAt.getTime() <= now) return "expired"
  return "available"
}

// Calendar months in UTC, clamped to the month's last day (Jan 31 + 1 month
// is Feb 28), so the result doesn't depend on the server's time zone
function addMonths(date: Date, months: number) {
  const target = new Date(date)
  const day = target.getUTCDate()
  target.setUTCDate(1)
  target.setUTCMonth(target.getUTCMonth() + months)
  const last = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)
  ).getUTCDate()
  target.setUTCDate(Math.min(day, last))
  return target
}

export function giftEndsAt(claimedAt: Date, months: number) {
  return addMonths(claimedAt, months)
}

// Allowances renew monthly from the claim, like a monthly subscription that
// started that day; the last period stops when the gift does
export function giftPeriod(claimedAt: Date, endsAt: Date, now = Date.now()) {
  let start = claimedAt
  for (let month = 1; month <= GIFT_MAX_MONTHS * 2; month++) {
    const next = addMonths(claimedAt, month)
    if (next.getTime() > now) {
      return {
        start,
        end: next.getTime() < endsAt.getTime() ? next : endsAt,
      }
    }
    start = next
  }
  return { start, end: endsAt }
}

export type ActiveGift = {
  id: string
  senderName: string
  claimedAt: Date
  endsAt: Date
  aiAllowance: number
  sandboxAllowance: number
}

export function isGiftActive(
  gift: {
    revokedAt: Date | null
    claimedAt: Date | null
    endsAt: Date | null
  },
  now = Date.now()
) {
  return (
    !gift.revokedAt &&
    gift.claimedAt !== null &&
    gift.endsAt !== null &&
    gift.claimedAt.getTime() <= now &&
    gift.endsAt.getTime() > now
  )
}

// Pro from a gift. A paid Clerk plan wins: the gift never changes what
// someone pays for, and claims are refused while one runs.
export function withGift(
  plan: AccountPlan,
  gift: ActiveGift | null | undefined,
  now = Date.now()
): AccountPlan {
  if (plan.tier === "paid" || !gift) return plan
  if (gift.endsAt.getTime() <= now || gift.claimedAt.getTime() > now)
    return plan
  return {
    tier: "paid",
    period: giftPeriod(gift.claimedAt, gift.endsAt, now),
    limits: {
      ...planLimits.paid,
      ai: gift.aiAllowance,
      sandbox: gift.sandboxAllowance,
    },
    gift: { id: gift.id, from: gift.senderName, endsAt: gift.endsAt },
  }
}

// Worded for the person holding the card
export const giftMessages = {
  invalid: "This gift link isn't valid. Check that you scanned the whole code.",
  revoked: "This gift is no longer available.",
  expired: "This gift link has expired.",
  claimed: "This gift has already been claimed.",
  ended: "Your gifted Pro access has ended.",
  routineCapacity:
    "There isn't enough room for the routines in this gift. Remove an existing routine and try again.",
  routineChoice:
    "Choose whether to start your routines and check your device’s time zone.",
  capacity:
    "There isn't enough room for all the starter bots. Free up space on your team and try again.",
  wrongEmail:
    "This gift is for a different email address. Sign in with the address it was sent to.",
  hasPro:
    "Your account already has Krafty Pro. You can claim this gift after your plan ends if the link is still valid.",
  hasGift:
    "Your account already has a gifted plan. Claim this one after it ends.",
} as const

// Why this account can't claim the gift, or null when it can. A gift the same
// account already claimed is fine: claiming is safe to retry.
export function claimRefusal(
  gift: GiftState & { recipientEmail: string | null },
  claimer: {
    userId: string
    verifiedEmails: string[]
    plan: Pick<AccountPlan, "tier" | "gift">
  },
  now = Date.now()
): string | null {
  if (gift.revokedAt) return giftMessages.revoked
  if (gift.claimedBy) {
    if (gift.claimedBy !== claimer.userId) return giftMessages.claimed
    return gift.endsAt && gift.endsAt.getTime() <= now
      ? giftMessages.ended
      : null
  }
  if (gift.expiresAt.getTime() <= now) return giftMessages.expired
  if (
    gift.recipientEmail &&
    !claimer.verifiedEmails.some(
      (email) => email.toLowerCase() === gift.recipientEmail
    )
  )
    return giftMessages.wrongEmail
  if (claimer.plan.tier === "paid")
    return claimer.plan.gift ? giftMessages.hasGift : giftMessages.hasPro
  return null
}

// "j••••@example.com": enough for the holder to know which address to use
export function maskEmail(email: string) {
  const [name, domain] = email.split("@")
  if (!domain) return "••••"
  return `${name.slice(0, 1)}••••@${domain}`
}
