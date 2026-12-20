import * as Sentry from "@sentry/nextjs"
import {
  ApiError as TriggerApiError,
  auth,
  runs,
  sessions,
} from "@trigger.dev/sdk"
import { chat, type ChatStartSessionParams } from "@trigger.dev/sdk/ai"
import { and, asc, desc, eq, inArray, notInArray, sql } from "drizzle-orm"

import { db } from "@/db"
import {
  bots,
  chatMembers,
  chats,
  groupChatInsertSchema,
  sidebarPreferences,
  type GroupChatInsert,
} from "@/db/schema"
import { firstSetupTask } from "@/lib/quick-setup-opening"
import { hasChatInput, postChatMessage } from "@/lib/chat-dispatch"
import { chatTranscriptStorage } from "@/lib/chat-transcript-storage"
import { delegationSourceId } from "@/lib/chat-origin"
import { chatTurnState } from "@/lib/chat-turn"
import {
  accountComputerId,
  claimHumanResume,
  computerInUseBy,
  ensureAccountComputer,
  pauseAccountComputer,
  readComputerControl,
  releaseComputerLease,
  releaseHumanComputerLease,
  releaseLeaseHeldBy,
  resetAccountComputer,
  restoreHumanResume,
  takeHumanComputerLease,
  touchComputer,
} from "@/lib/account-computer"
import {
  COMPUTER_CONTROL_INTERRUPTED,
  computerControlActionSchema,
  RESUME_TASK_TEXT,
  type ComputerControlAction,
  type ComputerControlResult,
} from "@/lib/computer-control-policy"
import {
  endDesktopViewerControl,
  liveDesktopViewer,
  pauseDesktopStreams,
  pendingDesktopPause,
} from "@/lib/desktop-viewer-registry"
import { getComputerInfo } from "@/lib/e2b"
import { SandboxMissingError } from "@/lib/sandbox-lifecycle"
import { SANDBOX_BUSY_ERROR } from "@/lib/sandbox-policy"
import type { ChatUIMessage } from "@/lib/sandbox-tools"
import { groupPinSchema, sidebarOrderSchema } from "@/lib/sidebar-order"
import { getUsage } from "@/lib/usage"
import { assertBotsAccess, provisionGroup } from "@/lib/teammates"
import type { chatAgent } from "@/trigger/chat"
import { startingBriefForBot } from "@/lib/bot-templates"
import { startBotSetupSession } from "@/lib/bot-setup-session"
import { teamOperationId } from "@/lib/team-policy"
import { hasBotAccess, type Caller } from "@/services/caller"
import { eraseDeletedChat } from "@/services/chat-erasure"
import { giftRoutineBrief } from "@/services/gifts"

const startSession = chat.createStartSessionAction<typeof chatAgent>("chat")
const loadStoredTranscript = chat.createLoadTranscriptAction(
  chatTranscriptStorage
)

// The user's chats, most recent first, each with the bots in it
export async function listChats(userId: string) {
  const rows = await db.query.chats.findMany({
    where: eq(chats.userId, userId),
    orderBy: desc(chats.lastMessageAt),
    with: {
      // Group members join together, so the bot ID settles the order
      members: {
        orderBy: [asc(chatMembers.joinedAt), asc(chatMembers.botId)],
        with: { bot: true },
      },
    },
  })

  // A chat whose bots were all deleted has nobody to show
  return rows.flatMap(({ members, ...chat }) =>
    members.length > 0
      ? [{ ...chat, bots: members.map((member) => member.bot) }]
      : []
  )
}

export type ChatWithBots = Awaited<ReturnType<typeof listChats>>[number]

// One of the user's chats with the bots in it, or null if it isn't theirs
export async function findChat(userId: string, chatId: string) {
  const row = await db.query.chats.findFirst({
    where: and(eq(chats.id, chatId), eq(chats.userId, userId)),
    with: {
      // Group members join together, so the bot ID settles the order
      members: {
        orderBy: [asc(chatMembers.joinedAt), asc(chatMembers.botId)],
        with: { bot: true },
      },
    },
  })
  if (!row) return null

  // A chat whose bots were all deleted has nobody to show
  const { members, ...chat } = row
  return members.length > 0
    ? { ...chat, bots: members.map((member) => member.bot) }
    : null
}

export async function getSidebarPreferences(userId: string) {
  const [preferences] = await db
    .select({
      conversationOrder: sidebarPreferences.conversationOrder,
      pinnedGroupIds: sidebarPreferences.pinnedGroupIds,
    })
    .from(sidebarPreferences)
    .where(eq(sidebarPreferences.userId, userId))
  return preferences ?? { conversationOrder: [], pinnedGroupIds: [] }
}

export async function setGroupPinned(
  userId: string,
  chatId: string,
  pinned: boolean
) {
  groupPinSchema.parse({ chatId, pinned })
  await db.transaction(async (tx) => {
    const [group] = await tx
      .select({ id: chats.id })
      .from(chats)
      .where(
        and(
          eq(chats.userId, userId),
          eq(chats.id, chatId),
          eq(chats.kind, "group")
        )
      )
      .for("key share")
    if (!group) throw new Error("Chat not found")

    // An atomic update keeps concurrent pins and leaves a retried pin in place.
    const ids = sidebarPreferences.pinnedGroupIds
    await tx
      .insert(sidebarPreferences)
      .values({ userId, pinnedGroupIds: pinned ? [chatId] : [] })
      .onConflictDoUpdate({
        target: sidebarPreferences.userId,
        set: {
          pinnedGroupIds: pinned
            ? sql`case when ${chatId} = any(${ids}) then ${ids} else array_append(${ids}, ${chatId}) end`
            : sql`array_remove(${ids}, ${chatId})`,
        },
      })
  })
}

export async function reorderPinnedGroups(userId: string, chatIds: string[]) {
  const ids = sidebarOrderSchema.parse(chatIds)
  await db.transaction(async (tx) => {
    const [prefs] = await tx
      .select({ pins: sidebarPreferences.pinnedGroupIds })
      .from(sidebarPreferences)
      .where(eq(sidebarPreferences.userId, userId))
      .for("update")
    // Match listChats: a group loses its sidebar row when its last bot goes.
    const groups = await tx
      .selectDistinct({ id: chats.id })
      .from(chats)
      .innerJoin(chatMembers, eq(chatMembers.chatId, chats.id))
      .where(
        and(
          eq(chats.userId, userId),
          eq(chats.kind, "group"),
          inArray(chats.id, prefs?.pins ?? [])
        )
      )
    const visible = new Set(groups.map((group) => group.id))
    if (ids.length !== visible.size || ids.some((id) => !visible.has(id)))
      throw new Error("Conversations changed. Try again.")
    await tx
      .update(sidebarPreferences)
      .set({ pinnedGroupIds: ids })
      .where(eq(sidebarPreferences.userId, userId))
  })
}

export async function reorderSidebarConversations(
  userId: string,
  chatIds: string[]
) {
  const ids = sidebarOrderSchema.parse(chatIds)
  const owned = await db
    .select({ id: chats.id })
    .from(chats)
    .where(and(eq(chats.userId, userId), inArray(chats.id, ids)))
  if (owned.length !== ids.length)
    throw new Error("Conversations changed. Try again.")
  await db
    .insert(sidebarPreferences)
    .values({ userId, conversationOrder: ids })
    .onConflictDoUpdate({
      target: sidebarPreferences.userId,
      set: { conversationOrder: ids },
    })
}

// chatId comes from the client; only the chat's owner may touch its session
async function ownedChat(userId: string, chatId: string) {
  const chat = await findChat(userId, chatId)
  if (!chat) throw new Error("Chat not found")
  return chat
}

// Billable actions are for plans that include the feature
async function assertBots(caller: Caller) {
  if (!(await hasBotAccess(caller))) {
    Sentry.logger.warn("Paid feature blocked: upgrade required", {
      "billing.feature": "bots",
      "user.id": caller.userId,
    })
    throw new Error("Upgrade required")
  }
}

export async function startChatSession(
  caller: Caller,
  params: ChatStartSessionParams<typeof chatAgent>,
  // Read only for the setup greeting, so most starts skip the user lookup
  firstName?: () => Promise<string | null | undefined>,
  { greet = startBotSetupSession }: { greet?: typeof startBotSetupSession } = {}
) {
  await assertBots(caller)
  const owned = await ownedChat(caller.userId, params.chatId)
  await assertBotsAccess(
    owned.userId,
    owned.bots.map((bot) => bot.id)
  )
  if (
    owned.kind === "direct" &&
    (!owned.bots[0].setupComplete || !owned.lastMessagePreview)
  ) {
    // Only Run it now provisions this direct chat. Its first message is the
    // reviewed task, so the normal proposal must never race it on preload.
    const bot = owned.bots[0]
    if (owned.id.startsWith("chat_quick_") && bot.setupComplete) {
      const sent = await postChatMessage(owned.id, firstSetupTask(bot), {
        botId: bot.id,
        once: true,
      })
      if (!sent?.publicAccessToken) throw new Error("Couldn't reach the bot")
      Sentry.logger?.info("first_run_started", { "bot.id": bot.id })
      return { publicAccessToken: sent.publicAccessToken }
    }
    const giftBrief = bot.setupComplete
      ? await giftRoutineBrief(owned.userId, bot.id, owned.id)
      : undefined
    const session = await greet(
      owned.id,
      bot,
      bot.setupComplete ? undefined : await firstName?.(),
      giftBrief ?? startingBriefForBot(bot)
    )
    return { publicAccessToken: session.publicAccessToken }
  }

  // The client may choose an addressee, never task config or session metadata.
  const session = await startSession({
    chatId: params.chatId,
    clientData: params.clientData,
  })

  Sentry.logger?.info("Chat session started", { "chat.id": params.chatId })

  return session
}

export async function mintChatAccessToken(caller: Caller, chatId: string) {
  // Sending needs a token, so a session started on a paid plan ends with it
  await assertBots(caller)
  const owned = await ownedChat(caller.userId, chatId)
  await assertBotsAccess(
    owned.userId,
    owned.bots.map((bot) => bot.id)
  )

  return auth.createPublicToken({
    scopes: { read: { sessions: chatId }, write: { sessions: chatId } },
    expirationTime: "1h",
  })
}

// What the chat's agent run is doing, for a client waiting on a reply that
// hasn't started streaming. Session tokens can't read run status, so the
// server reads it for the chat's owner: "queued" means no worker has picked
// the turn up yet, "pending_version" that it waits for a deployment.
// Which of the person's bots is using their computer, for an open Desktop view.
// The app reads the same from GET /api/v1/chats/:id/status, so no route of its own.
export async function getComputerInUse(userId: string, chatId: string) {
  await ownedChat(userId, chatId)
  const [inUseBy, control] = await Promise.all([
    computerInUseBy(userId),
    readComputerControl(userId),
  ])
  return { inUseBy, control }
}

export async function getChatTurnStatus(userId: string, chatId: string) {
  await ownedChat(userId, chatId)
  // The bot using the account's computer right now, if any. `control` is
  // additive: installed builds keep reading `inUseBy` and ignore it.
  const [inUseBy, control] = await Promise.all([
    computerInUseBy(userId),
    readComputerControl(userId),
  ])

  let runId: string | null | undefined
  try {
    runId = (await sessions.retrieve(chatId)).currentRunId
  } catch (error) {
    // No session yet: the first message will start one
    if (error instanceof TriggerApiError && error.status === 404)
      return { state: chatTurnState(undefined), inUseBy, control }
    throw error
  }
  if (!runId) return { state: chatTurnState(undefined), inUseBy, control }

  const run = await runs.retrieve(runId)
  return { state: chatTurnState(run.status), runId, inUseBy, control }
}

// Whether the account computer exists, and whether it is paused or running.
// Sandbox.getInfo does not create or resume. Opening this does not spend time.
export async function getComputerStatus(userId: string, chatId: string) {
  await ownedChat(userId, chatId)
  const [inUseBy, control, sandboxId] = await Promise.all([
    computerInUseBy(userId),
    readComputerControl(userId),
    accountComputerId(userId),
  ])
  if (!sandboxId)
    return { state: "none" as const, missing: false, inUseBy, control }
  try {
    const info = await getComputerInfo(sandboxId)
    return {
      state:
        info.state === "running" ? ("running" as const) : ("paused" as const),
      missing: false,
      inUseBy,
      control,
    }
  } catch (error) {
    if (error instanceof SandboxMissingError)
      return { state: "paused" as const, missing: true, inUseBy, control }
    throw error
  }
}

// runs.cancel stops that run. It does not close the chat session, trim its
// stream, or delete the Neon transcript. Those steps belong to eraseChatSession
// (lib/trigger-session-erasure.ts). If cancel fails, the lease swap still
// blocks computer tools.
async function cancelAgentRun(runId: string) {
  try {
    await runs.cancel(runId)
  } catch (cause) {
    if (cause instanceof TriggerApiError && (cause.status ?? 500) < 500) return
    throw cause
  }
}

export async function setComputerControl(
  userId: string,
  chatId: string,
  action: ComputerControlAction,
  deps: {
    signal?: AbortSignal
    viewerId?: string
    leaseId?: string
    cancelRun?: (runId: string) => Promise<void>
    postMessage?: typeof postChatMessage
  } = {}
): Promise<ComputerControlResult> {
  await ownedChat(userId, chatId)
  const {
    action: chosen,
    viewerId,
    leaseId,
  } = computerControlActionSchema.parse({
    action,
    viewerId: deps.viewerId,
    leaseId: deps.leaseId,
  })
  if (chosen === "take") {
    const viewer = liveDesktopViewer(viewerId, userId, chatId)
    if (
      !viewer?.isLive() ||
      deps.signal?.aborted ||
      (viewer.confirm && !(await viewer.confirm(deps.signal)))
    )
      throw new Error(COMPUTER_CONTROL_INTERRUPTED)
    const taken = await takeHumanComputerLease(
      userId,
      chatId,
      undefined,
      deps.signal,
      viewer.isLive,
      leaseId
    )
    if (taken.replacedRunId)
      await (deps.cancelRun ?? cancelAgentRun)(taken.replacedRunId).catch(
        (error: unknown) => {
          Sentry.captureException(error, {
            extra: { chatId, runId: taken.replacedRunId },
          })
        }
      )
    return { control: taken.control }
  }
  if (!leaseId) return { control: await readComputerControl(userId) }
  if (chosen === "release") {
    endDesktopViewerControl(viewerId, userId, chatId)
    // Idle or interrupted. A resume already in flight keeps its key.
    await releaseHumanComputerLease(userId, ["idle", "interrupted"], leaseId)
    return { control: await readComputerControl(userId) }
  }
  const claimed = await claimHumanResume(userId, undefined, leaseId)
  if (claimed) {
    // Free the computer before the message. A resuming lease is still a
    // human lease, and the bot's first computer call would stop if it saw one.
    if (!(await releaseComputerLease(userId, claimed.resumingKey)))
      return { control: await readComputerControl(userId) }
    let inputSeq: number | undefined
    try {
      const dispatched = await (deps.postMessage ?? postChatMessage)(
        claimed.chatId,
        { id: claimed.messageId, text: RESUME_TASK_TEXT },
        { botId: claimed.botId ?? undefined, once: true }
      )
      inputSeq = dispatched?.inputSeq
    } catch (error) {
      await restoreHumanResume(userId, claimed).catch((restoreError: unknown) =>
        Sentry.captureException(restoreError, { extra: { chatId } })
      )
      throw error
    }
    return {
      control: await readComputerControl(userId),
      resumed: { chatId: claimed.chatId, inputSeq },
    }
  }
  return { control: await readComputerControl(userId) }
}

// The chat a delegated chat came from, when both are this user's. A source
// that was deleted or belongs to someone else is never revealed.
export async function getChatOrigin(userId: string, chatId: string) {
  await ownedChat(userId, chatId)
  let metadata: unknown
  try {
    metadata = (await sessions.retrieve(chatId)).metadata
  } catch (error) {
    if (error instanceof TriggerApiError && error.status === 404) return null
    throw error
  }
  const sourceId = delegationSourceId(metadata, chatId)
  if (!sourceId) return null
  const source = await findChat(userId, sourceId)
  if (!source) return null
  return {
    chatId: source.id,
    name: source.name ?? source.bots[0]?.name ?? "Teammate",
  }
}

export async function loadTranscript(userId: string, chatId: string) {
  const chat = await ownedChat(userId, chatId)

  const transcript = await loadStoredTranscript({ chatId })

  // The setup cards are saved before any turn exists. An empty Trigger
  // stream has no turn-complete event, so subscribing would block Connect.
  const messages = transcript.messages as ChatUIMessage[]
  const emptyGroup =
    chat.kind === "group" &&
    messages.length === 0 &&
    !transcript.cursors?.lastOutEventId &&
    !(await hasChatInput(chatId))
  const waitingForConnection =
    messages.length === 2 &&
    messages[1].id.startsWith("access_bot_quick_") &&
    !transcript.cursors?.lastOutEventId
  return {
    ...transcript,
    messages,
    ...(emptyGroup && { emptyGroup }),
    ...(waitingForConnection && { waitingForConnection }),
  }
}

// Every plan can view its computer while it has seconds left: the free plan
// has a small monthly allowance, so the check is the remaining time, not the plan.
export async function getDesktopUrl(caller: Caller, chatId: string) {
  // Any chat of the person's shows the account's one computer
  const chat = await ownedChat(caller.userId, chatId)
  if (pendingDesktopPause(chat.userId)) throw new Error(SANDBOX_BUSY_ERROR)

  // Showing the desktop starts the sandbox
  const usage = await getUsage(chat.userId)
  if (!usage || usage.remaining.sandbox <= 0) {
    Sentry.logger.warn("Desktop blocked: usage limit reached", {
      "user.id": chat.userId,
      "chat.id": chatId,
      "usage.kind": "sandbox",
    })
    throw new Error("Usage limit reached")
  }

  // The gateway authenticates again and keeps provider tokens server-side.
  try {
    const sandboxId = await ensureAccountComputer(chat.userId)
    // Opening the screen is use: it restarts the free 30-day retention clock
    await touchComputer(chat.userId)
    await getComputerInfo(sandboxId)
  } catch (error) {
    if (error instanceof SandboxMissingError) return { missing: true as const }
    throw error
  }
  return {
    missing: false as const,
    url: `/api/chats/${encodeURIComponent(chatId)}/desktop`,
    inUseBy: await computerInUseBy(chat.userId),
    control: await readComputerControl(chat.userId),
  }
}

// Resets the computer for every bot of the account
export async function resetDesktop(caller: Caller, chatId: string) {
  await ownedChat(caller.userId, chatId)
  const usage = await getUsage(caller.userId)
  if (!usage || usage.remaining.sandbox <= 0)
    throw new Error("Usage limit reached")
  const sandboxId = await accountComputerId(caller.userId)
  if (!sandboxId) {
    await ensureAccountComputer(caller.userId)
    return
  }
  await resetAccountComputer(caller.userId, sandboxId)
}

// Pauses the computer for every bot of the account
export async function pauseDesktop(userId: string, chatId: string) {
  await ownedChat(userId, chatId)
  await pauseDesktopStreams(userId, () => pauseAccountComputer(userId))
}

// A client retry with the same requestId returns the chat already made
export async function createGroupChat(
  userId: string,
  values: GroupChatInsert,
  requestId?: string
) {
  const chat = await provisionGroup(
    userId,
    values,
    requestId === undefined
      ? undefined
      : `chat_${teamOperationId(userId, "group-chat", requestId)}`
  )

  Sentry.logger?.info("Group chat created", {
    "user.id": userId,
    "chat.id": chat.id,
    "chat.bot_count": values.botIds.length,
  })

  return chat
}

export async function updateGroupChat(
  userId: string,
  chatId: string,
  values: GroupChatInsert
) {
  const data = groupChatInsertSchema.parse(values)
  const botIds = [...new Set(data.botIds)]

  // The IDs come from the client; every one must be a bot of this user
  const owned = await db
    .select({ id: bots.id })
    .from(bots)
    .where(and(eq(bots.userId, userId), inArray(bots.id, botIds)))
  if (botIds.length < 2 || owned.length !== botIds.length) {
    throw new Error("Bot not found")
  }

  const chat = await db.transaction(async (tx) => {
    const [chat] = await tx
      .update(chats)
      .set({ name: data.name })
      .where(
        and(
          eq(chats.id, chatId),
          eq(chats.userId, userId),
          eq(chats.kind, "group")
        )
      )
      .returning()
    if (!chat) throw new Error("Chat not found")

    await tx
      .delete(chatMembers)
      .where(
        and(
          eq(chatMembers.chatId, chatId),
          notInArray(chatMembers.botId, botIds)
        )
      )

    // Bots that stay keep the row they joined with, and so their place
    await tx
      .insert(chatMembers)
      .values(botIds.map((botId) => ({ chatId, botId })))
      .onConflictDoNothing()

    return chat
  })

  Sentry.logger?.info("Group chat updated", {
    "user.id": userId,
    "chat.id": chat.id,
    "chat.bot_count": botIds.length,
  })

  return chat
}

export async function deleteGroupChat(
  userId: string,
  chatId: string,
  eraseChat: (chatId: string) => Promise<void> = eraseDeletedChat
) {
  // Erase its Trigger.dev session first, once the chat is known to be theirs
  const owned = await db.query.chats.findFirst({
    columns: { id: true },
    where: and(
      eq(chats.id, chatId),
      eq(chats.userId, userId),
      eq(chats.kind, "group")
    ),
  })
  if (!owned) throw new Error("Chat not found")
  await eraseChat(owned.id)

  // Memberships go with the chat; the bots stay. A lease the chat held is
  // released, so the person's other chats can use the computer right away.
  const chat = await db.transaction(async (tx) => {
    await releaseLeaseHeldBy(tx, userId, { chatId })
    const [chat] = await tx
      .delete(chats)
      .where(
        and(
          eq(chats.id, chatId),
          eq(chats.userId, userId),
          eq(chats.kind, "group")
        )
      )
      .returning({ id: chats.id })
    if (!chat) throw new Error("Chat not found")
    await tx
      .update(sidebarPreferences)
      .set({
        pinnedGroupIds: sql`array_remove(${sidebarPreferences.pinnedGroupIds}, ${chatId})`,
      })
      .where(eq(sidebarPreferences.userId, userId))
    return chat
  })

  Sentry.logger?.info("Group chat deleted", {
    "user.id": userId,
    "chat.id": chat.id,
  })
}
