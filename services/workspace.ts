import * as Sentry from "@sentry/node"
import { runs } from "@trigger.dev/sdk"
import { and, asc, desc, eq } from "drizzle-orm"

import { db } from "@/db"
import { bots, chatMembers, chats } from "@/db/schema"
import {
  botActivityFromRuns,
  type WorkspaceBot,
} from "@/lib/workspace-activity"

// Each of this user's bots with what it is doing now, from the chat runs in
// their own chats only. Shared by the web workspace and /api/v1/bots/activity.
export async function listWorkspaceBots(
  userId: string,
  options: { activity?: boolean } = {}
): Promise<WorkspaceBot[]> {
  const [team, members] = await Promise.all([
    db
      .select({
        id: bots.id,
        name: bots.name,
        job: bots.job,
        avatar: bots.avatar,
        setupComplete: bots.setupComplete,
      })
      .from(bots)
      .where(eq(bots.userId, userId))
      .orderBy(asc(bots.createdAt)),
    db
      .select({ id: chats.id, kind: chats.kind, botId: chatMembers.botId })
      .from(chats)
      .innerJoin(chatMembers, eq(chatMembers.chatId, chats.id))
      .innerJoin(bots, eq(bots.id, chatMembers.botId))
      .where(and(eq(chats.userId, userId), eq(bots.userId, userId)))
      .orderBy(
        desc(chats.lastMessageAt),
        asc(chats.id),
        asc(chatMembers.joinedAt),
        asc(chatMembers.botId)
      ),
  ])
  if (!team.length) return []

  // Newest chats come first. A group can show activity but never replaces a
  // bot's direct chat as its workspace link.
  const direct = new Map<string, string>()
  const byChat = new Map<
    string,
    { id: string; kind: "direct" | "group"; botIds: string[] }
  >()
  for (const { id, kind, botId } of members) {
    const chat = byChat.get(id)
    if (chat) chat.botIds.push(botId)
    else byChat.set(id, { id, kind, botIds: [botId] })
    if (kind === "direct" && !direct.has(botId)) direct.set(botId, id)
  }
  let activity = new Map<string, "working" | "queued">()
  let available = true
  try {
    if (options.activity !== false && byChat.size) {
      const activityChats = [...byChat.values()]
      const active = []
      for await (const run of runs.list(
        {
          taskIdentifier: "chat",
          tag: activityChats.map((chat) => `chat:${chat.id}`),
          status: [
            "EXECUTING",
            "QUEUED",
            "DEQUEUED",
            "DELAYED",
            "PENDING_VERSION",
          ],
          limit: 100,
        },
        { retry: { maxAttempts: 1 } }
      ))
        active.push(run)
      activity = botActivityFromRuns(activityChats, active)
    }
  } catch (error) {
    available = false
    Sentry.captureException(error, { tags: { surface: "workspace-activity" } })
  }
  return team.map((bot) => ({
    id: bot.id,
    name: bot.name,
    job: bot.job,
    avatar: bot.avatar,
    chatId: direct.get(bot.id) ?? null,
    activity:
      activity.get(bot.id) ??
      (!bot.setupComplete
        ? "setup"
        : !available || options.activity === false
          ? "unknown"
          : "ready"),
  }))
}
