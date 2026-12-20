import { and, asc, count, eq, inArray } from "drizzle-orm"
import { nanoid } from "nanoid"

import { db } from "@/db"
import {
  botInsertSchema,
  bots,
  chatMembers,
  chatTranscripts,
  chats,
  groupChatInsertSchema,
  type BotInsert,
  type GroupChatInsert,
} from "@/db/schema"
import { withSandboxLock } from "@/lib/sandbox-lock"
import type { ChatUIMessage } from "@/lib/sandbox-tools"
import { assertChatMessages } from "@/lib/chat-message-validation"
import {
  assertBotCapacity,
  FREE_BOT_LIMIT_ERROR,
  planLimits,
} from "@/lib/billing-policy"
import { getAccountPlan, getUsage } from "@/lib/usage"
import { isChatGPTSelected } from "@/lib/chatgpt-connection"
import { canUseAI } from "@/lib/chatgpt-policy"

// Both plans include bots; computers need the paid plan. Read from the cached
// plan (lib/usage.ts), not Clerk on every agent tool call.
export async function assertTeamAccess(userId: string, computer = false) {
  if (computer && (await getAccountPlan(userId)).tier !== "paid") {
    throw new Error("Upgrade required")
  }
  const usage = await getUsage(userId)
  if (
    !usage ||
    !canUseAI(usage.remaining.ai, await isChatGPTSelected(userId)) ||
    (computer && usage.remaining.sandbox <= 0)
  ) {
    throw new Error("Usage limit reached")
  }
}

// On the free plan only the account's oldest bots work, up to the plan's
// count, so bots kept from a lapsed Pro plan wait until it's renewed.
export async function assertBotsAccess(
  userId: string,
  botIds: readonly string[]
) {
  const plan = await getAccountPlan(userId)
  if (plan.tier === "free") await assertFreeBotAccess(userId, botIds)
}

export function assertBotAccess(userId: string, botId: string) {
  return assertBotsAccess(userId, [botId])
}

// The worker needs both checks. Use the same fresh gift and billing decision
// for the member limit and the allowance, even if a gift changes mid-read.
export async function getBotUsage(userId: string, botId: string) {
  const usage = await getUsage(userId)
  if (usage.tier === "free") await assertFreeBotAccess(userId, [botId])
  return usage
}

async function assertFreeBotAccess(userId: string, botIds: readonly string[]) {
  const usable = await db
    .select({ id: bots.id })
    .from(bots)
    .where(eq(bots.userId, userId))
    .orderBy(asc(bots.createdAt), asc(bots.id))
    .limit(planLimits.free.bots)
  const allowed = new Set(usable.map((bot) => bot.id))
  if (!botIds.every((id) => allowed.has(id)))
    throw new Error(FREE_BOT_LIMIT_ERROR)
}

type Opening = { preview: string; messages: ChatUIMessage[] }

// Used by authenticated actions and durable agent tools; never imports Next.js.
export async function provisionTeammate(
  userId: string,
  values: BotInsert,
  ids = { botId: nanoid(), chatId: nanoid() },
  options: { setup?: boolean; computer?: boolean; opening?: Opening } = {}
) {
  const data = botInsertSchema.parse(values)
  return withSandboxLock(`team:${userId}`, async () => {
    const existing = await db.query.bots.findFirst({
      where: and(eq(bots.id, ids.botId), eq(bots.userId, userId)),
    })
    if (existing) return { bot: existing, chatId: ids.chatId }
    const [size] = await db
      .select({ value: count() })
      .from(bots)
      .where(eq(bots.userId, userId))
    const plan = await getAccountPlan(userId)
    assertBotCapacity(plan.tier, size.value)
    const computer = !options.setup && options.computer !== false
    await assertTeamAccess(userId, computer)
    // The account computer is created on the first real desktop or tool request.
    const bot = await db.transaction((tx) =>
      insertTeammate(tx, userId, data, ids, !options.setup, options.opening)
    )
    return { bot, chatId: ids.chatId }
  })
}

// The caller holds the team lock and has checked capacity. A gift uses the
// same writes inside its claim transaction so a partial team can't commit.
export async function insertTeammate(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  userId: string,
  data: BotInsert,
  ids: { botId: string; chatId: string },
  setupComplete: boolean,
  opening?: Opening
) {
  const [bot] = await tx
    .insert(bots)
    .values({
      ...data,
      id: ids.botId,
      userId,
      instructions: data.instructions || null,
      setupComplete,
    })
    .returning()
  await tx.insert(chats).values({
    id: ids.chatId,
    userId,
    kind: "direct",
    lastMessagePreview: opening?.preview,
  })
  await tx.insert(chatMembers).values({ chatId: ids.chatId, botId: bot.id })
  if (opening) {
    await assertChatMessages(opening.messages)
    await tx.insert(chatTranscripts).values({
      chatId: ids.chatId,
      entries: opening.messages.map((message) => ({
        id: message.id,
        message,
        final: true,
      })),
    })
  }
  return bot
}

export async function provisionGroup(
  userId: string,
  values: GroupChatInsert,
  id = nanoid()
) {
  const data = groupChatInsertSchema.parse(values)
  if ((await getAccountPlan(userId)).tier === "free")
    throw new Error("Group chats require a paid plan.")
  const botIds = [...new Set(data.botIds)]
  if (botIds.length < 2 || botIds.length > 8)
    throw new Error("Pick between two and eight different bots.")
  return db.transaction(async (tx) => {
    const owned = await tx
      .select({ id: bots.id })
      .from(bots)
      .where(and(eq(bots.userId, userId), inArray(bots.id, botIds)))
    if (owned.length !== botIds.length) throw new Error("Bot not found")
    const [inserted] = await tx
      .insert(chats)
      .values({ id, userId, kind: "group", name: data.name })
      .onConflictDoNothing()
      .returning({ id: chats.id })
    const row = await tx.query.chats.findFirst({
      where: and(
        eq(chats.id, id),
        eq(chats.userId, userId),
        eq(chats.kind, "group")
      ),
    })
    if (!row) throw new Error("Chat not found")
    // A retry must preserve the original roster and any later edits.
    if (!inserted) return row
    await tx
      .insert(chatMembers)
      .values(botIds.map((botId) => ({ chatId: id, botId })))
      .onConflictDoNothing()
    return row
  })
}
