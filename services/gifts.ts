import * as Sentry from "@sentry/node"
import { and, count, desc, eq, gt, inArray, isNull, sql } from "drizzle-orm"

import { db } from "@/db"
import {
  bots,
  botInsertSchema,
  chatMembers,
  chats,
  giftCreateSchema,
  gifts,
  routines,
  type Gift,
  type GiftCreateInput,
  type Routine,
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
  giftRoutineChoiceSchema,
  giftStatus,
  isGiftActive,
  maskEmail,
  type GiftRoutine,
  type GiftRoutineChoice,
  type GiftStarterBot,
  type GiftStatus,
} from "@/lib/gift-policy"
import {
  describeSchedule,
  lastSeriesDate,
  nextRunAt,
  ROUTINE_LIMITS,
} from "@/lib/routine-policy"
import { teamOperationId } from "@/lib/team-policy"
import { planLimits } from "@/lib/billing-policy"
import { insertTeammate } from "@/lib/teammates"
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
      ...(bot.routine && { routine: bot.routine }),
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

function starterId(userId: string, giftId: string, index: number) {
  return teamOperationId(userId, "gift-bot", `${giftId}:${index}`)
}

function routineBrief({
  title,
  schedule,
  timezone,
  enabled,
}: Pick<Routine, "title" | "schedule" | "timezone" | "enabled">) {
  return { title, schedule: describeSchedule(schedule, timezone), enabled }
}

// An immediate chat open can beat the greeting queued by claimGift. Only
// the routine created for this exact starter can supply its opening brief.
export async function giftRoutineBrief(
  userId: string,
  botId: string,
  chatId: string
) {
  const suffix = botId.startsWith("bot_") && botId.slice(4)
  if (!suffix || chatId !== `chat_${suffix}`) return
  const id = teamOperationId(userId, "gift-routine", suffix)
  const [row] = await db
    .select({
      title: routines.title,
      schedule: routines.schedule,
      timezone: routines.timezone,
      enabled: routines.enabled,
    })
    .from(routines)
    .where(
      and(
        eq(routines.id, id),
        eq(routines.userId, userId),
        eq(routines.botId, botId),
        eq(routines.chatId, chatId)
      )
    )
  // A paused routine has no stored next run even while its series is active.
  if (!row || !nextRunAt(row.schedule, row.timezone, new Date())) return
  return routineBrief(row)
}

// Reopen the original direct chats in gift order. Respect edits and deletions
// instead of treating the card's original descriptions as the current team.
async function claimedStarters(
  userId: string,
  gift: Gift,
  reader: Pick<typeof db, "select"> = db
) {
  if (!gift.starterBots.length) return []
  const chatIds = gift.starterBots.map(
    (_, index) => `chat_${starterId(userId, gift.id, index)}`
  )
  const rows = await reader
    .select({
      chatId: chats.id,
      bot: { name: bots.name, job: bots.job, avatar: bots.avatar },
    })
    .from(chats)
    .innerJoin(chatMembers, eq(chatMembers.chatId, chats.id))
    .innerJoin(bots, eq(bots.id, chatMembers.botId))
    .where(
      and(
        eq(chats.userId, userId),
        eq(bots.userId, userId),
        eq(chats.kind, "direct"),
        inArray(chats.id, chatIds)
      )
    )
  const byChat = new Map(rows.map((row) => [row.chatId, row]))
  return chatIds.flatMap((id) => byChat.get(id) ?? [])
}

export type GiftPreview =
  | { state: "invalid" | "revoked" | "expired" | "claimed" }
  | {
      state: "available" | "yours"
      recipientName: string
      senderName: string
      message: string
      months: number
      computerHours: number
      bots: {
        name: string
        job: string
        avatar: string
        routine?: Pick<GiftRoutine, "title" | "schedule"> & {
          weeks?: number
          lastDate?: string
          description?: string
        }
      }[]
      // Masked, so the holder knows which account to use
      emailHint: string | null
      chatId?: string | null
      endsAt: Date | null
      ended: boolean
    }

function previewStarter({ name, job, avatar, routine }: GiftStarterBot) {
  return {
    name,
    job,
    avatar,
    ...(routine && {
      routine: {
        title: routine.title,
        schedule: {
          kind: routine.schedule.kind,
          time: routine.schedule.time,
          days: routine.schedule.days,
        },
        ...(routine.schedule.series && {
          weeks: routine.schedule.series.questions.length,
          lastDate: lastSeriesDate(routine.schedule.series),
          description: describeSchedule(routine.schedule, "UTC"),
        }),
      },
    }),
  }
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
  const team = yours && viewerId ? await claimedStarters(viewerId, gift) : null
  return {
    state: yours ? "yours" : "available",
    recipientName: gift.recipientName,
    senderName: gift.senderName,
    message: gift.message,
    months: gift.months,
    computerHours: gift.sandboxAllowance / 3600,
    ...(team && { chatId: team[0]?.chatId ?? null }),
    bots: team
      ? team.map(({ bot }) => bot)
      : gift.starterBots.map(previewStarter),
    emailHint: gift.recipientEmail ? maskEmail(gift.recipientEmail) : null,
    endsAt: yours ? gift.endsAt : null,
    ended: yours && !isGiftActive(gift, now),
  }
}

export type ClaimGiftResult =
  | { ok: true; endsAt: Date; chatId: string | null }
  | { ok: false; error: string }

type ClaimDeps = Secret & {
  routineChoice?: GiftRoutineChoice
  // The account's verified email addresses, read only for locked gifts
  verifiedEmails: () => Promise<string[]>
  // Runs the bots' first greetings after the response (Next's after())
  afterResponse: (work: () => Promise<void>) => void
  greet?: typeof startBotSetupSession
  now?: number
  getPlan?: typeof getAccountPlan
}

// Only the database writes belong inside the transaction. Clerk reads happen
// before the lock and greetings run after commit, with a stable message ID.
export async function claimGift(
  userId: string,
  token: string,
  deps: ClaimDeps
): Promise<ClaimGiftResult> {
  const gift = await giftForToken(token, giftLinkSecret(deps.secret))
  if (!gift) return { ok: false, error: giftMessages.invalid }

  const verifiedEmails =
    gift.recipientEmail && !gift.claimedBy ? await deps.verifiedEmails() : []
  const claimer = { userId, verifiedEmails, plan: { tier: "free" as const } }
  const refusal = claimRefusal(gift, claimer, deps.now)
  if (refusal) return { ok: false, error: refusal }
  const plan = gift.claimedBy
    ? claimer.plan
    : await (deps.getPlan ?? getAccountPlan)(userId, { fresh: true })

  const outcome = await db.transaction(async (tx) => {
    // Same key as provisionTeammate's session lock. Serialize cards and
    // ordinary bot creation per account, then lock the card across accounts.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`team:${userId}`}, 0))`
    )
    const [current] = await tx
      .select()
      .from(gifts)
      .where(eq(gifts.id, gift.id))
      .for("update")
    if (!current) return { error: giftMessages.invalid }
    const now = deps.now ?? Date.now()
    const denied = claimRefusal(current, { ...claimer, plan }, now)
    if (denied) return { error: denied }
    // A successful transaction already created every starter. Never recreate
    // bots the owner subsequently removed or dispatch another opening turn.
    if (current.claimedBy) {
      const team = await claimedStarters(userId, current, tx)
      return {
        endsAt: current.endsAt!,
        starters: [],
        chatId: team[0]?.chatId ?? null,
      }
    }

    const at = new Date(now)
    const [running] = await tx
      .select({ id: gifts.id })
      .from(gifts)
      .where(
        and(
          eq(gifts.claimedBy, userId),
          isNull(gifts.revokedAt),
          gt(gifts.endsAt, at)
        )
      )
      .limit(1)
    if (running) return { error: giftMessages.hasGift }

    const choice = giftRoutineChoiceSchema.safeParse(deps.routineChoice).data
    if (!choice && current.starterBots.some((bot) => bot.routine))
      return { error: giftMessages.routineChoice }
    // A late claim joins the next date. Once a series ends, its bot and
    // the rest of the gift are still claimable without an expired schedule.
    const upcoming = current.starterBots.map(({ routine }) =>
      routine && choice
        ? nextRunAt(routine.schedule, choice.timezone, at)
        : null
    )
    const routineCount = upcoming.filter(Boolean).length
    if (routineCount) {
      const [size] = await tx
        .select({ value: count() })
        .from(routines)
        .where(eq(routines.userId, userId))
      if (size.value + routineCount > ROUTINE_LIMITS.paid)
        return { error: giftMessages.routineCapacity }
    }

    if (current.starterBots.length) {
      const [size] = await tx
        .select({ value: count() })
        .from(bots)
        .where(eq(bots.userId, userId))
      if (size.value + current.starterBots.length > planLimits.paid.bots)
        return { error: giftMessages.capacity }
    }
    const endsAt = giftEndsAt(at, current.months)
    await tx
      .update(gifts)
      .set({ claimedBy: userId, claimedAt: at, endsAt })
      .where(eq(gifts.id, current.id))

    const starters = []
    for (const [index, starter] of current.starterBots.entries()) {
      const id = starterId(userId, current.id, index)
      const chatId = `chat_${id}`
      const bot = await insertTeammate(
        tx,
        userId,
        botInsertSchema.parse(starter),
        { botId: `bot_${id}`, chatId },
        true
      )
      // The normal createRoutine path checks a committed plan and bot. Here
      // both are new, so write under the same claim lock and capacity check.
      const routine = upcoming[index] ? starter.routine : undefined
      if (routine && choice) {
        const { timezone, enabled } = choice
        await tx.insert(routines).values({
          ...routine,
          id: teamOperationId(userId, "gift-routine", id),
          userId,
          botId: bot.id,
          chatId,
          timezone,
          enabled,
          nextRunAt: enabled ? upcoming[index] : null,
        })
      }
      starters.push({
        bot,
        chatId,
        brief:
          routine && choice
            ? routineBrief({ ...routine, ...choice })
            : starter.brief,
      })
    }
    return { endsAt, starters, chatId: starters[0]?.chatId ?? null }
  })
  if (!outcome.starters) return { ok: false, error: outcome.error }
  forgetAccountPlan(userId)
  for (const { bot, chatId, brief } of outcome.starters) {
    deps.afterResponse(async () => {
      try {
        await (deps.greet ?? startBotSetupSession)(
          chatId,
          bot,
          undefined,
          brief
        )
      } catch (error) {
        // Opening the chat retries the greeting.
        Sentry.captureException(error, { extra: { botId: bot.id } })
      }
    })
  }
  return {
    ok: true,
    endsAt: outcome.endsAt,
    chatId: outcome.chatId,
  }
}
