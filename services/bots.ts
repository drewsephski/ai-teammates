import * as Sentry from "@sentry/node"
import { and, asc, eq, inArray, isNotNull, sql } from "drizzle-orm"
import { z } from "zod"

import { db } from "@/db"
import {
  botInsertSchema,
  bots,
  chatMembers,
  chats,
  type BotInsert,
  type Bot,
} from "@/db/schema"
import { releaseLeaseHeldBy } from "@/lib/account-computer"
import { provisionTeammate } from "@/lib/teammates"
import { createBotAvatar } from "@/lib/bot-avatar"
import { findStartingRole } from "@/lib/bot-templates"
import { startBotSetupSession } from "@/lib/bot-setup-session"
import { teamOperationId } from "@/lib/team-policy"
import { FREE_BOT_LIMIT_ERROR } from "@/lib/billing-policy"
import {
  pinnedBotOrderSchema,
  pinnedBotOrderUpdates,
} from "@/lib/pinned-bot-order"
import { hasBotAccess, type Caller } from "@/services/caller"
import { eraseDeletedChat } from "@/services/chat-erasure"
import { initializeFantasySettings } from "@/services/fantasy-football"
import { fantasyModeSchema } from "@/lib/fantasy-football-policy"
import { fantasyFootballPresetId } from "@/lib/fantasy-football"

// The user's bots, oldest first
export async function listBots(userId: string) {
  return db.query.bots.findMany({
    where: eq(bots.userId, userId),
    orderBy: asc(bots.createdAt),
  })
}

export async function findBot(userId: string, botId: string) {
  const bot = await db.query.bots.findFirst({
    where: and(eq(bots.id, botId), eq(bots.userId, userId)),
  })
  return bot ?? null
}

export type CreateBotResult =
  | { ok: true; bot: Bot; chatId: string }
  | { ok: false; usageLimit: "ai" | "sandbox" }
  | { ok: false; planLimit: "bots" }

// Client-made idempotency key, so a retried create never makes a second one
export const requestIdSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[a-zA-Z0-9_-]+$/)

export const createBotInputSchema = z
  .object({
    requestId: requestIdSchema,
    presetId: z.string().optional(),
    fantasyMode: fantasyModeSchema.optional(),
  })
  .refine(
    (value) =>
      value.fantasyMode === undefined ||
      value.presetId === fantasyFootballPresetId,
    "Choose Fantasy Coach before setting its lineup mode."
  )

export async function createBot(
  { userId, has }: Caller,
  input: z.infer<typeof createBotInputSchema>,
  // Read only for the setup greeting, after the bot exists
  firstName: (() => Promise<string | null | undefined>) | undefined,
  afterResponse: (work: () => Promise<void>) => void
): Promise<CreateBotResult> {
  if (!(await hasBotAccess({ userId, has }))) {
    Sentry.logger.warn("Bot creation blocked: upgrade required", {
      "user.id": userId,
    })
    throw new Error("Upgrade required")
  }
  const { requestId, fantasyMode } = createBotInputSchema.parse(input)
  // A workspace preset, or a template picked on a public page
  const preset =
    input.presetId === undefined ? undefined : findStartingRole(input.presetId)
  if (input.presetId !== undefined && !preset)
    throw new Error("Unknown starting role")
  const operationId = teamOperationId(userId, "bot-setup", requestId)
  let provisioned: Awaited<ReturnType<typeof provisionTeammate>>
  try {
    provisioned = await provisionTeammate(
      userId,
      {
        name: preset?.name ?? "New Bot",
        job: preset?.job ?? "Not configured",
        instructions: preset?.instructions ?? null,
        avatar: preset?.avatar ?? createBotAvatar(),
      },
      { botId: `bot_${operationId}`, chatId: `chat_${operationId}` },
      { setup: !preset, computer: false }
    )
  } catch (error) {
    if (error instanceof Error) {
      if (error.message === FREE_BOT_LIMIT_ERROR)
        return { ok: false, planLimit: "bots" }
      if (error.message === "Usage limit reached")
        return { ok: false, usageLimit: "ai" }
    }
    throw error
  }
  const { bot, chatId } = provisioned
  if (input.presetId === fantasyFootballPresetId)
    await initializeFantasySettings(userId, bot.id, fantasyMode ?? "manual")
  Sentry.logger.info("Bot created", { "user.id": userId, "bot.id": bot.id })
  // The saved bot is usable now. A provider outage must not turn a successful
  // creation into a timeout. The HTTP adapter keeps this work alive with after().
  afterResponse(async () => {
    try {
      await startBotSetupSession(
        chatId,
        bot,
        bot.setupComplete ? undefined : await firstName?.(),
        preset?.brief
      )
    } catch (error) {
      // Opening the chat retries startup if this best-effort greeting failed.
      Sentry.captureException(error, { extra: { botId: bot.id, chatId } })
    }
  })
  return { ok: true, bot, chatId }
}

export async function setBotPinned(
  userId: string,
  botId: string,
  pinned: boolean
) {
  const input = z
    .object({ botId: z.string().min(1).max(128), pinned: z.boolean() })
    .parse({ botId, pinned })
  const [bot] = await db
    .update(bots)
    .set({ pinnedAt: input.pinned ? new Date() : null })
    .where(and(eq(bots.id, input.botId), eq(bots.userId, userId)))
    .returning({ id: bots.id })
  if (!bot) throw new Error("Bot not found")
}

export async function reorderPinnedBots(userId: string, botIds: string[]) {
  const ids = pinnedBotOrderSchema.parse(botIds)

  await db.transaction(async (tx) => {
    // Lock before reading ordering slots so concurrent reorder/pin changes are atomic.
    const rows = await tx
      .select({ id: bots.id, pinnedAt: bots.pinnedAt })
      .from(bots)
      .where(
        and(
          eq(bots.userId, userId),
          inArray(bots.id, ids),
          isNotNull(bots.pinnedAt)
        )
      )
      .orderBy(bots.id)
      .for("update")
    const updates = pinnedBotOrderUpdates(ids, rows)
    const cases = updates.map(
      ({ id, pinnedAt }) =>
        sql`WHEN ${id} THEN ${pinnedAt.toISOString()}::timestamptz`
    )
    await tx
      .update(bots)
      .set({ pinnedAt: sql`CASE ${bots.id} ${sql.join(cases, sql` `)} END` })
      .where(
        and(
          eq(bots.userId, userId),
          inArray(bots.id, ids),
          isNotNull(bots.pinnedAt)
        )
      )
  })
}

export async function updateBot(
  userId: string,
  botId: string,
  values: BotInsert
) {
  const data = botInsertSchema.parse(values)

  const [bot] = await db
    .update(bots)
    .set({
      ...data,
      instructions: data.instructions || null,
      // Appearance-only edits keep a blank bot's conversational setup active.
      setupComplete: sql`${bots.setupComplete} OR ${data.job !== "Not configured"}`,
    })
    .where(and(eq(bots.id, botId), eq(bots.userId, userId)))
    .returning()
  if (!bot) throw new Error("Bot not found")

  Sentry.logger.info("Bot updated", { "user.id": userId, "bot.id": bot.id })

  return bot
}

export async function deleteBot(
  userId: string,
  botId: string,
  eraseChat: (chatId: string) => Promise<void> = eraseDeletedChat
) {
  // Its direct chats go with it. Erase their Trigger.dev sessions first, while
  // the rows (and their sealing keys) still say whose they are.
  const direct = await db
    .select({ id: chats.id })
    .from(chats)
    .innerJoin(chatMembers, eq(chatMembers.chatId, chats.id))
    .where(
      and(
        eq(chats.userId, userId),
        eq(chats.kind, "direct"),
        eq(chatMembers.botId, botId)
      )
    )
  for (const chat of direct) await eraseChat(chat.id)

  // The account computer stays; a lease this bot held is released, so the
  // person's other bots can use it right away.
  await db.transaction(async (tx) => {
    const [owned] = await tx
      .select({ id: bots.id })
      .from(bots)
      .where(and(eq(bots.id, botId), eq(bots.userId, userId)))
    if (!owned) throw new Error("Bot not found")

    await releaseLeaseHeldBy(tx, userId, { botId })

    // A direct chat is nothing without its bot; memberships go with the bot
    await tx
      .delete(chats)
      .where(
        and(
          eq(chats.userId, userId),
          eq(chats.kind, "direct"),
          inArray(
            chats.id,
            tx
              .select({ id: chatMembers.chatId })
              .from(chatMembers)
              .where(eq(chatMembers.botId, botId))
          )
        )
      )

    const [bot] = await tx
      .delete(bots)
      .where(and(eq(bots.id, botId), eq(bots.userId, userId)))
      .returning({ id: bots.id })
    if (!bot) throw new Error("Bot not found")
  })

  Sentry.logger.info("Bot deleted", { "user.id": userId, "bot.id": botId })
}
