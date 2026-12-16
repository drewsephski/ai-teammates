import * as Sentry from "@sentry/node"
import { and, desc, eq, gt, isNull, ne, sql } from "drizzle-orm"

import { db } from "@/db"
import {
  giftCreateSchema,
  gifts,
  type Gift,
  type GiftCreateInput,
} from "@/db/schema"
import { createBotAvatar } from "@/lib/bot-avatar"
import { startBotSetupSession } from "@/lib/bot-setup-session"
import { botPresets } from "@/lib/bot-presets"
import { botTemplates, findStartingRole } from "@/lib/bot-templates"
import {
  giftLinkSecret,
  giftToken,
  giftUrl,
  newGiftId,
  verifyGiftToken,
} from "@/lib/gift-links"
import {
  claimRefusal,
  giftBotInstructions,
  giftEndsAt,
  giftMessages,
  giftStatus,
  isGiftActive,
  maskEmail,
  type GiftStarterBot,
  type GiftStatus,
} from "@/lib/gift-policy"
import { teamOperationId } from "@/lib/team-policy"
import { provisionTeammate } from "@/lib/teammates"
import { forgetAccountPlan, getAccountPlan } from "@/lib/usage"

// Gifts of Pro (db/schema.ts `gifts`, rules in lib/gift-policy.ts). Admins
// make and revoke them; whoever holds the link claims one once, on the web.
// There is deliberately no /api/v1 claim route: App Review requires in-app
// unlocks of paid features to use in-app purchase, so the iPhone app only
// sees the result, through the plan in /api/v1/usage.

type Secret = { secret?: string }

// The starting roles an admin can give, for the form's picker
export function giftRoleOptions() {
  return [
    ...botPresets.map((preset) => ({
      id: preset.id,
      name: preset.name,
      job: preset.job,
    })),
    ...botTemplates.map((template) => ({
      id: template.id,
      name: template.name,
      job: template.job,
    })),
  ]
}

export async function createGift(
  adminId: string,
  input: GiftCreateInput,
  options: Secret & { now?: number } = {}
) {
  const data = giftCreateSchema.parse(input)
  const secret = giftLinkSecret(options.secret)
  const now = options.now ?? Date.now()
  const starterBots: GiftStarterBot[] = data.bots.map((bot) => {
    const role = bot.roleId ? findStartingRole(bot.roleId) : undefined
    if (bot.roleId && !role) throw new Error("Unknown starting role")
    return {
      name: bot.name,
      job: bot.job,
      instructions: giftBotInstructions(
        role?.instructions,
        bot.note,
        data.recipientName
      ),
      avatar: role?.avatar ?? createBotAvatar(),
      ...(role?.brief && { brief: role.brief }),
    }
  })
  const [gift] = await db
    .insert(gifts)
    .values({
      id: newGiftId(),
      createdBy: adminId,
      recipientName: data.recipientName,
      recipientEmail: data.recipientEmail || null,
      senderName: data.senderName,
      message: data.message,
      months: data.months,
      aiAllowance: Math.round(data.aiDollars * 1_000_000),
      sandboxAllowance: Math.round(data.computerHours * 3600),
      starterBots,
      expiresAt: new Date(now + data.linkDays * 86_400_000),
    })
    .returning()
  return adminGift(gift, secret, now)
}

export type AdminGift = ReturnType<typeof adminGift>

function adminGift(gift: Gift, secret: string, now: number) {
  return {
    id: gift.id,
    recipientName: gift.recipientName,
    recipientEmail: gift.recipientEmail,
    senderName: gift.senderName,
    months: gift.months,
    aiAllowance: gift.aiAllowance,
    sandboxAllowance: gift.sandboxAllowance,
    bots: gift.starterBots.map((bot) => bot.name),
    status: giftStatus(gift, now),
    active: isGiftActive(gift, now),
    link: giftUrl(giftToken(gift.id, secret)),
    expiresAt: gift.expiresAt,
    claimedAt: gift.claimedAt,
    endsAt: gift.endsAt,
    revokedAt: gift.revokedAt,
    createdAt: gift.createdAt,
  }
}

// Every gift, newest first. Admin only: the caller checks the role.
export async function listGifts(options: Secret & { now?: number } = {}) {
  const secret = giftLinkSecret(options.secret)
  const now = options.now ?? Date.now()
  const rows = await db
    .select()
    .from(gifts)
    .orderBy(desc(gifts.createdAt))
    .limit(200)
  return rows.map((gift) => adminGift(gift, secret, now))
}

// Stops an unclaimed link working, or ends a claimed gift's Pro at once
export async function revokeGift(giftId: string) {
  const [gift] = await db
    .update(gifts)
    .set({ revokedAt: new Date() })
    .where(and(eq(gifts.id, giftId), isNull(gifts.revokedAt)))
    .returning({ claimedBy: gifts.claimedBy })
  if (!gift) throw new Error("Gift not found")
  if (gift.claimedBy) forgetAccountPlan(gift.claimedBy)
}

async function giftForToken(token: string, secret: string) {
  const id = verifyGiftToken(token, secret)
  if (!id) return null
  const gift = await db.query.gifts.findFirst({ where: eq(gifts.id, id) })
  return gift ?? null
}

export type GiftPreview =
  | { state: "invalid" | "revoked" | "expired" | "claimed" }
  | {
      state: "available" | "yours"
      recipientName: string
      senderName: string
      message: string
      months: number
      bots: { name: string; job: string; avatar: string }[]
      // Masked, so the holder knows which account to use
      emailHint: string | null
      endsAt: Date | null
      ended: boolean
    }

// What the gift page shows the person holding the link. The message is shown
// only while the gift can be claimed, and to the account that claimed it.
export async function previewGift(
  token: string,
  viewerId: string | null,
  options: Secret & { now?: number } = {}
): Promise<GiftPreview> {
  const gift = await giftForToken(token, giftLinkSecret(options.secret))
  if (!gift) return { state: "invalid" }
  const now = options.now ?? Date.now()
  const status: GiftStatus = giftStatus(gift, now)
  const yours = status === "claimed" && gift.claimedBy === viewerId
  if (status !== "available" && !yours) return { state: status }
  return {
    state: yours ? "yours" : "available",
    recipientName: gift.recipientName,
    senderName: gift.senderName,
    message: gift.message,
    months: gift.months,
    bots: gift.starterBots.map(({ name, job, avatar }) => ({
      name,
      job,
      avatar,
    })),
    emailHint: gift.recipientEmail ? maskEmail(gift.recipientEmail) : null,
    endsAt: yours ? gift.endsAt : null,
    ended: yours && !isGiftActive(gift, now),
  }
}

export type ClaimGiftResult =
  | { ok: true; endsAt: Date; chatId: string | null }
  | { ok: false; error: string }

type ClaimDeps = Secret & {
  // The account's verified email addresses, read only for locked gifts
  verifiedEmails: () => Promise<string[]>
  // Runs the bots' first greetings after the response (Next's after())
  afterResponse: (work: () => Promise<void>) => void
  firstName?: () => Promise<string | null | undefined>
  now?: number
  getPlan?: typeof getAccountPlan
}

// Claims the gift for this account, once, then makes its starter bots. Safe
// to retry: claiming a gift the account already holds finishes the bots.
export async function claimGift(
  userId: string,
  token: string,
  deps: ClaimDeps
): Promise<ClaimGiftResult> {
  const now = deps.now ?? Date.now()
  const gift = await giftForToken(token, giftLinkSecret(deps.secret))
  if (!gift) return { ok: false, error: giftMessages.invalid }

  const getPlan = deps.getPlan ?? getAccountPlan
  const refusal = claimRefusal(
    gift,
    {
      userId,
      verifiedEmails:
        gift.recipientEmail && gift.claimedBy !== userId
          ? await deps.verifiedEmails()
          : [],
      // Fresh from Clerk, in case they subscribed a moment ago
      plan:
        gift.claimedBy === userId
          ? { tier: "free" }
          : await getPlan(userId, { fresh: true }),
    },
    now
  )
  if (refusal) return { ok: false, error: refusal }

  const at = new Date(now)
  const outcome = await db.transaction(async (tx) => {
    // One claim at a time per account, so two cards can't both start
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`gift:${userId}`}))`
    )
    if (gift.claimedBy !== userId) {
      const [running] = await tx
        .select({ id: gifts.id })
        .from(gifts)
        .where(
          and(
            eq(gifts.claimedBy, userId),
            ne(gifts.id, gift.id),
            isNull(gifts.revokedAt),
            gt(gifts.endsAt, at)
          )
        )
        .limit(1)
      if (running) return { error: giftMessages.hasGift }
      // Only an unclaimed, live gift changes hands: a second claim, even at
      // the same moment, matches no row
      const [claimed] = await tx
        .update(gifts)
        .set({
          claimedBy: userId,
          claimedAt: at,
          endsAt: giftEndsAt(at, gift.months),
        })
        .where(
          and(
            eq(gifts.id, gift.id),
            isNull(gifts.claimedBy),
            isNull(gifts.revokedAt),
            gt(gifts.expiresAt, at)
          )
        )
        .returning()
      if (claimed) return { gift: claimed }
    }
    const [current] = await tx.select().from(gifts).where(eq(gifts.id, gift.id))
    if (current?.claimedBy === userId && !current.revokedAt)
      return { gift: current }
    return {
      error:
        (current &&
          claimRefusal(
            current,
            { userId, verifiedEmails: [], plan: { tier: "free" } },
            now
          )) ||
        giftMessages.claimed,
    }
  })
  if (!outcome.gift) return { ok: false, error: outcome.error }
  const claimed = outcome.gift
  forgetAccountPlan(userId)
  if (gift.claimedBy !== userId)
    Sentry.logger.info("Gift claimed", {
      "user.id": userId,
      "gift.id": claimed.id,
    })

  let chatId: string | null = null
  try {
    for (const [index, starter] of claimed.starterBots.entries()) {
      const operationId = teamOperationId(
        userId,
        "gift-bot",
        `${claimed.id}:${index}`
      )
      const made = await provisionTeammate(
        userId,
        {
          name: starter.name,
          job: starter.job,
          instructions: starter.instructions,
          avatar: starter.avatar,
        },
        { botId: `bot_${operationId}`, chatId: `chat_${operationId}` },
        { setup: false, computer: false }
      )
      chatId ??= made.chatId
      // Sent once per bot (startBotSetupSession), so a retry adds nothing
      deps.afterResponse(async () => {
        try {
          await startBotSetupSession(
            made.chatId,
            made.bot,
            await deps.firstName?.(),
            starter.brief
          )
        } catch (error) {
          // Opening the chat retries the greeting
          Sentry.captureException(error, { extra: { botId: made.bot.id } })
        }
      })
    }
  } catch (error) {
    Sentry.captureException(error, { extra: { giftId: claimed.id } })
    return {
      ok: false,
      error:
        "Your gift is claimed, but we couldn't set up its bots. Try again.",
    }
  }
  return { ok: true, endsAt: claimed.endsAt!, chatId }
}
