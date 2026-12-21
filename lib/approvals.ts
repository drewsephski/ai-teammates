import * as Sentry from "@sentry/node"
import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  lt,
  sql,
} from "drizzle-orm"

import { db } from "@/db"
import {
  approvalRules,
  approvals,
  bots,
  type ApprovalDecision,
} from "@/db/schema"
import {
  APPROVAL_DECIDED_ERROR,
  APPROVAL_EXPIRED_ERROR,
  APPROVAL_TTL_MS,
  approvalDecisionPrompt,
  approvalDisplayPrompt,
  approvalExecutedPrompt,
  batchDecisionPrompt,
  approvalMessageId,
  approvalRuleApplies,
  standingRuleAllowed,
} from "@/lib/approval-policy"
import {
  EMAIL_CHANGED_ERROR,
  editEmailDraft,
  publicEmailDraft,
  type EmailContent,
} from "@/lib/email-draft"
import { postChatMessage } from "@/lib/chat-dispatch"
import {
  APPROVAL_WINDOW_MS,
  APPROVAL_WINDOW_USES,
  COMPUTER_APPROVAL_FRESH_MS,
  computerDecisionPrompt,
  MAX_PENDING_COMPUTER_APPROVALS,
  type DeclinedAction,
} from "@/lib/computer-approval-policy"
import { recordActivity } from "@/lib/notify"

// Whether the owner's "Always allow" covers this call: the same bot, action
// and connected account, and never a high-risk action
// How long a declined app call is refused outright when asked again unchanged
export const DECLINE_MEMORY_MS = 24 * 3_600_000
export const DECLINED_REPEAT_ERROR =
  "The owner declined this exact request in the last day. Nothing was done. Don't ask again or try another way; tell them what you can do instead."

export async function hasApprovalRule(
  botId: string,
  toolSlug: string,
  accountId: string,
  tags?: readonly string[]
) {
  const [rule] = await db
    .select({
      toolSlug: approvalRules.toolSlug,
      accountId: approvalRules.accountId,
    })
    .from(approvalRules)
    .where(
      and(eq(approvalRules.botId, botId), eq(approvalRules.toolSlug, toolSlug))
    )
  return (
    !!rule && approvalRuleApplies(rule, { slug: toolSlug, accountId, tags })
  )
}

// The owner's standing rules, for review and revocation
export async function listApprovalRules(userId: string) {
  return db
    .select({
      botId: approvalRules.botId,
      botName: bots.name,
      toolSlug: approvalRules.toolSlug,
      accountId: approvalRules.accountId,
      createdAt: approvalRules.createdAt,
    })
    .from(approvalRules)
    .innerJoin(bots, eq(bots.id, approvalRules.botId))
    .where(eq(approvalRules.userId, userId))
    .orderBy(desc(approvalRules.createdAt))
}

export async function revokeApprovalRule(
  userId: string,
  botId: string,
  toolSlug: string
) {
  const [row] = await db
    .delete(approvalRules)
    .where(
      and(
        eq(approvalRules.userId, userId),
        eq(approvalRules.botId, botId),
        eq(approvalRules.toolSlug, toolSlug)
      )
    )
    .returning({ botId: approvalRules.botId })
  if (!row) throw new Error("Rule not found")
  await recordActivity({
    userId,
    kind: "approval_decided",
    title: "Always allow removed",
    detail: toolSlug,
    botId,
    dedupeKey: `approval-rule:${botId}:${toolSlug}:revoked:${Date.now()}`,
  })
}

// Holds a connected-app call, or a committing computer action, for the owner
// and tells their phone
export async function requestApproval(call: {
  userId: string
  botId: string
  chatId: string
  toolkit: string
  toolSlug: string
  accountId: string
  arguments: Record<string, unknown>
  summary: string
  kind?: "app" | "computer"
  hostname?: string
  action?: "submit" | "post" | "send" | "delete" | "buy"
  preview?: string
  // The message that started the task, so its outcome can follow the approval
  originMessageId?: string
  // The reply that asked, so its requests are decided and reported together
  batchId?: string
}) {
  if ((call.kind ?? "app") === "app") {
    // The owner already said no to exactly this: refuse without a new card
    const [declined] = await db
      .select({ id: approvals.id })
      .from(approvals)
      .where(
        and(
          eq(approvals.userId, call.userId),
          eq(approvals.botId, call.botId),
          eq(approvals.toolSlug, call.toolSlug),
          eq(approvals.accountId, call.accountId),
          eq(approvals.state, "denied"),
          gt(approvals.decidedAt, new Date(Date.now() - DECLINE_MEMORY_MS)),
          eq(approvals.arguments, call.arguments)
        )
      )
      .limit(1)
    if (declined) throw new Error(DECLINED_REPEAT_ERROR)
  } else {
    const [{ pending }] = await db
      .select({ pending: count() })
      .from(approvals)
      .where(
        and(
          eq(approvals.userId, call.userId),
          eq(approvals.chatId, call.chatId),
          eq(approvals.kind, "computer"),
          eq(approvals.state, "pending"),
          gt(approvals.expiresAt, new Date())
        )
      )
    if (pending >= MAX_PENDING_COMPUTER_APPROVALS)
      throw new Error(
        "Several computer steps are already waiting for the owner in this chat. Wait for their decision."
      )
  }
  const [row] = await db
    .insert(approvals)
    .values({ ...call, expiresAt: new Date(Date.now() + APPROVAL_TTL_MS) })
    .returning()
  const [bot] = await db
    .select({ name: bots.name })
    .from(bots)
    .where(eq(bots.id, call.botId))
  const name = bot?.name ?? "Your bot"
  await recordActivity(
    {
      userId: call.userId,
      kind: "approval_requested",
      title: `${name} needs your approval`,
      detail: call.summary,
      botId: call.botId,
      chatId: call.chatId,
      dedupeKey: `approval:${row.id}:requested`,
    },
    {
      title: `${name} needs your approval`,
      body: call.summary,
      path: `/chats/${call.chatId}`,
      category: "approval",
      data: { approvalId: row.id },
    }
  )
  return row
}

// The stored call, exactly once, for the bot that asked. App approvals only:
// a computer approval can't be spent on an app call, or the other way round.
export async function claimApproval(
  userId: string,
  botId: string,
  approvalId: string,
  chatId?: string
) {
  const [row] = await db
    .update(approvals)
    .set({ state: "running" })
    .where(
      and(
        eq(approvals.id, approvalId),
        eq(approvals.userId, userId),
        eq(approvals.botId, botId),
        chatId ? eq(approvals.chatId, chatId) : undefined,
        eq(approvals.kind, "app"),
        eq(approvals.state, "approved"),
        // Approved within the request's lifetime; never months later
        gt(approvals.decidedAt, new Date(Date.now() - APPROVAL_TTL_MS))
      )
    )
    .returning()
  return row
}

// A computer approval for this bot and chat, as it stands
export async function readComputerApproval(
  userId: string,
  botId: string,
  chatId: string,
  approvalId: string
) {
  const [row] = await db
    .select({
      state: approvals.state,
      action: approvals.action,
      hostname: approvals.hostname,
      claimedAt: approvals.claimedAt,
      uses: approvals.uses,
      decidedAt: approvals.decidedAt,
      arguments: approvals.arguments,
    })
    .from(approvals)
    .where(
      and(
        eq(approvals.id, approvalId),
        eq(approvals.userId, userId),
        eq(approvals.botId, botId),
        eq(approvals.chatId, chatId),
        eq(approvals.kind, "computer")
      )
    )
  if (!row) return undefined
  const { arguments: stored, ...approval } = row
  // A shell approval runs only the command the owner saw
  const command = typeof stored.command === "string" ? stored.command : null
  return { ...approval, command }
}

// Spends one gesture of a computer approval, atomically: the first spend
// claims it (approved, decided within the hour); later ones must fall inside
// its window. Returns false when nothing is left to spend.
export async function spendComputerApproval(
  userId: string,
  botId: string,
  chatId: string,
  approvalId: string,
  // Only an unspent approval: a shell command runs once
  options: { once?: boolean } = {}
) {
  const now = new Date()
  const owned = and(
    eq(approvals.id, approvalId),
    eq(approvals.userId, userId),
    eq(approvals.botId, botId),
    eq(approvals.chatId, chatId),
    eq(approvals.kind, "computer")
  )
  const [claimed] = await db
    .update(approvals)
    .set({ state: "running", claimedAt: now, uses: 1 })
    .where(
      and(
        owned,
        eq(approvals.state, "approved"),
        gt(approvals.expiresAt, now),
        gt(
          approvals.decidedAt,
          new Date(now.getTime() - COMPUTER_APPROVAL_FRESH_MS)
        )
      )
    )
    .returning({ id: approvals.id })
  if (claimed || options.once) return !!claimed
  const [again] = await db
    .update(approvals)
    .set({ uses: sql`${approvals.uses} + 1` })
    .where(
      and(
        owned,
        inArray(approvals.state, ["running", "executed"]),
        gte(approvals.claimedAt, new Date(now.getTime() - APPROVAL_WINDOW_MS)),
        lt(approvals.uses, APPROVAL_WINDOW_USES)
      )
    )
    .returning({ id: approvals.id })
  return !!again
}

// Records each spent gesture's outcome. Any success makes the approval
// executed; it is failed only when nothing it covered succeeded.
export async function completeComputerApproval(
  approvalId: string,
  outcome: { ok: boolean; result: unknown }
) {
  await db
    .update(approvals)
    .set({
      state: outcome.ok
        ? "executed"
        : sql`case when ${approvals.state} = 'executed' then 'executed'::approval_state else 'failed'::approval_state end`,
      result: sql`coalesce(${approvals.result}, '[]'::jsonb) || ${JSON.stringify([outcome])}::jsonb`,
    })
    .where(eq(approvals.id, approvalId))
}

// What the owner declined that this turn must not retry: read from the
// database by the decision message's approval ID, never from the ID alone
export async function declinedFor(
  userId: string,
  approvalId: string
): Promise<DeclinedAction[]> {
  const [named] = await db
    .select({ batchId: approvals.batchId })
    .from(approvals)
    .where(and(eq(approvals.id, approvalId), eq(approvals.userId, userId)))
  if (!named) return []
  // Every decline wake remains bound to all declines in the same batch.
  const rows = await db
    .select({
      kind: approvals.kind,
      toolkit: approvals.toolkit,
      action: approvals.action,
      hostname: approvals.hostname,
    })
    .from(approvals)
    .where(
      and(
        eq(approvals.userId, userId),
        eq(approvals.state, "denied"),
        named.batchId
          ? eq(approvals.batchId, named.batchId)
          : eq(approvals.id, approvalId)
      )
    )
  return rows.map((row) =>
    row.kind === "computer"
      ? { kind: "computer", action: row.action, hostname: row.hostname }
      : { kind: "app", toolkit: row.toolkit }
  )
}

export async function completeApproval(
  approvalId: string,
  outcome: { ok: boolean; result: unknown }
) {
  await db
    .update(approvals)
    .set({ state: outcome.ok ? "executed" : "failed", result: outcome.result })
    .where(eq(approvals.id, approvalId))
}

export async function listApprovals(
  userId: string,
  options: { state?: "pending"; limit?: number } = {}
) {
  await expireApprovals(userId)
  return db.query.approvals.findMany({
    where: and(
      eq(approvals.userId, userId),
      options.state ? eq(approvals.state, options.state) : undefined
    ),
    columns: {
      arguments: true,
      id: true,
      botId: true,
      chatId: true,
      toolkit: true,
      toolSlug: true,
      kind: true,
      hostname: true,
      action: true,
      summary: true,
      state: true,
      expiresAt: true,
      decidedAt: true,
      createdAt: true,
    },
    orderBy: desc(approvals.createdAt),
    limit: options.limit ?? 50,
  })
}

export async function getApproval(userId: string, approvalId: string) {
  await expireApprovals(userId)
  const row = await db.query.approvals.findFirst({
    where: and(eq(approvals.id, approvalId), eq(approvals.userId, userId)),
  })
  if (!row) throw new Error("Approval not found")
  return row
}

async function expireApprovals(userId: string) {
  await db
    .update(approvals)
    .set({ state: "expired" })
    .where(
      and(
        eq(approvals.userId, userId),
        eq(approvals.state, "pending"),
        lt(approvals.expiresAt, new Date())
      )
    )
}

export type ApprovalDispatch = typeof postChatMessage

// Runs an approved app call from the decision (runApprovedCall in
// lib/composio.ts). Undefined when there was nothing to run.
export type ApprovalRunner = (approval: {
  id: string
  userId: string
  botId: string
  chatId: string
  kind: "app" | "computer"
}) => Promise<{ ok: boolean; result: unknown } | undefined>

// The task an approval belongs to: the message that started the turn that
// asked, followed through earlier approvals. A routine run's ID when the
// approval came from a routine (recordRoutineRunOutcome).
export async function approvalOrigin(
  userId: string,
  chatId: string,
  approvalId: string
) {
  return (await approvalOrigins(userId, chatId, [approvalId])).get(approvalId)
}

export async function approvalOrigins(
  userId: string,
  chatId: string,
  approvalIds: string[]
) {
  const origins = new Map<string, string>()
  if (!approvalIds.length) return origins
  const rows = await db
    .select({ id: approvals.id, originMessageId: approvals.originMessageId })
    .from(approvals)
    .where(
      and(
        eq(approvals.userId, userId),
        eq(approvals.chatId, chatId),
        inArray(approvals.id, [...new Set(approvalIds)])
      )
    )
  for (const row of rows) {
    if (row.originMessageId) origins.set(row.id, row.originMessageId)
  }
  return origins
}

// The owner's answer. Approving an app action runs the stored call right
// away when a runner is given; the caller wakes the bot with the result. Without
// one (or for a computer step, which needs the screen) the bot runs it
// through runApprovedAction.
async function recordApprovalDecision(
  userId: string,
  approvalId: string,
  decision: ApprovalDecision,
  email?: {
    expectedArguments: Record<string, unknown>
    arguments: Record<string, unknown>
  },
  run?: ApprovalRunner
) {
  const row = await getApproval(userId, approvalId)
  if (row.state === "expired") throw new Error(APPROVAL_EXPIRED_ERROR)
  const [decided] = await db
    .update(approvals)
    .set({
      state: decision === "deny" ? "denied" : "approved",
      decidedAt: new Date(),
      ...(email && { arguments: email.arguments }),
    })
    .where(
      and(
        eq(approvals.id, approvalId),
        eq(approvals.userId, userId),
        eq(approvals.state, "pending"),
        gt(approvals.expiresAt, new Date()),
        ...(email ? [eq(approvals.arguments, email.expectedArguments)] : [])
      )
    )
    .returning()
  if (!decided) {
    // A double tap from the phone and the web lands here; the first one won
    throw new Error(email ? EMAIL_CHANGED_ERROR : APPROVAL_DECIDED_ERROR)
  }
  // "Always allow" saves a rule only for a low-risk app action, bound to its
  // account. On a computer or high-risk approval it is a plain approval, so
  // installed apps' Always allow button stays safe.
  const saveRule = decision === "always" && standingRuleAllowed(row)
  if (saveRule)
    await db
      .insert(approvalRules)
      .values({
        userId,
        botId: row.botId,
        toolSlug: row.toolSlug,
        accountId: row.accountId,
      })
      .onConflictDoUpdate({
        target: [approvalRules.botId, approvalRules.toolSlug],
        set: { accountId: row.accountId, createdAt: new Date() },
      })
  const effective = decision === "always" && !saveRule ? "approve" : decision

  await recordActivity({
    userId,
    kind: "approval_decided",
    title: decision === "deny" ? "Request declined" : "Request approved",
    detail: row.summary,
    botId: row.botId,
    chatId: row.chatId,
    dedupeKey: `approval:${row.id}:decided`,
  })

  if (decision !== "deny" && row.botId.startsWith("bot_quick_")) {
    // A failed analytics lookup must never interfere with execution.
    try {
      const [first] = await db
        .select({ id: approvals.id })
        .from(approvals)
        .where(
          and(
            eq(approvals.userId, userId),
            eq(approvals.botId, row.botId),
            inArray(approvals.state, [
              "approved",
              "running",
              "executed",
              "failed",
            ])
          )
        )
        .orderBy(asc(approvals.decidedAt), asc(approvals.id))
        .limit(1)
      if (first?.id === row.id)
        Sentry.logger.info("first_approval", { "bot.id": row.botId })
    } catch (error) {
      Sentry.captureException(error)
    }
  }

  // Ran here, so an approval never waits on the bot to remember it. A runner
  // that fails leaves the claim to runApprovedAction, as before.
  let ran: Awaited<ReturnType<ApprovalRunner>>
  if (run && effective !== "deny" && row.kind === "app") {
    ran = await run(row).catch((error: unknown) => {
      Sentry.captureException(error, { extra: { approvalId } })
      return undefined
    })
  }

  return { approval: decided, effective, ran }
}

// A successful decision always wakes the bot, even when other cards still
// wait. Return the input cursor so an open chat watches the confirmation turn.
async function wakeAfterDecision(
  approval: { id: string; chatId: string; botId: string },
  message: Parameters<ApprovalDispatch>[1],
  dispatch: ApprovalDispatch
): Promise<{ woke: boolean; inputSeq?: number }> {
  try {
    const receipt = await dispatch(approval.chatId, message, {
      botId: approval.botId,
    })
    return { woke: true, ...(receipt && { inputSeq: receipt.inputSeq }) }
  } catch (error) {
    // The decision stands; the bot picks it up when the person next writes
    Sentry.captureException(error, { extra: { approvalId: approval.id } })
    return { woke: false }
  }
}

export async function decideApproval(
  userId: string,
  approvalId: string,
  decision: ApprovalDecision,
  email?: {
    expectedArguments: Record<string, unknown>
    arguments: Record<string, unknown>
  },
  dispatch: ApprovalDispatch = postChatMessage,
  run?: ApprovalRunner
) {
  const { approval, effective, ran } = await recordApprovalDecision(
    userId,
    approvalId,
    decision,
    email,
    run
  )
  const waiting = await pendingInBatch(userId, approval.batchId)
  const prompt =
    approval.kind === "computer"
      ? computerDecisionPrompt(
          approval,
          effective === "deny" ? "deny" : "approve"
        )
      : ran && effective !== "deny"
        ? approvalExecutedPrompt(approval, effective, ran)
        : approvalDecisionPrompt(approval, effective)
  const wake = await wakeAfterDecision(
    approval,
    {
      id: approvalMessageId(approval.id, decision),
      text: `${prompt} Confirm this decision and its actual outcome in a short reply now.${waiting ? ` ${waiting} other requests are still waiting for the owner. Leave those pending; do not run, recreate or decide them.` : ""}`,
      displayPrompt: approvalDisplayPrompt(effective),
    },
    dispatch
  )
  return { approval, ran, waiting, ...wake }
}

async function batchItems(userId: string, batchId: string) {
  return db
    .select({
      id: approvals.id,
      summary: approvals.summary,
      kind: approvals.kind,
      state: approvals.state,
      result: approvals.result,
      arguments: approvals.arguments,
      expiresAt: approvals.expiresAt,
    })
    .from(approvals)
    .where(and(eq(approvals.userId, userId), eq(approvals.batchId, batchId)))
    .orderBy(approvals.createdAt)
}

function waitingInBatch(userId: string, batchId: string) {
  return and(
    eq(approvals.userId, userId),
    eq(approvals.batchId, batchId),
    eq(approvals.state, "pending"),
    gt(approvals.expiresAt, new Date())
  )
}

// Only the subscribed rows need draft parsing. The independent count also
// includes pending requests outside the mounted cards.
export async function approvalBatchStatus(
  userId: string,
  batchId: string | null,
  ids: string[]
) {
  await expireApprovals(userId)
  const rows = await db
    .select({
      id: approvals.id,
      state: approvals.state,
      arguments: approvals.arguments,
      batchPending: batchId
        ? db.$count(approvals, waitingInBatch(userId, batchId))
        : sql<number>`0`,
    })
    .from(approvals)
    .where(
      and(
        eq(approvals.userId, userId),
        batchId ? eq(approvals.batchId, batchId) : isNull(approvals.batchId),
        inArray(approvals.id, ids)
      )
    )
  return rows.map((row) => ({
    id: row.id,
    state: row.state,
    batchPending: row.batchPending,
    revision: publicEmailDraft(row.arguments)?.revision ?? null,
  }))
}

// How many of a reply's requests are still waiting, for its cards
export async function pendingInBatch(userId: string, batchId: string | null) {
  if (!batchId) return 0
  return db.$count(approvals, waitingInBatch(userId, batchId))
}

export async function reviewBatch(userId: string, batchId: string) {
  const rows = await batchItems(userId, batchId)
  const now = Date.now()
  return rows
    .filter((row) => row.state === "pending" && row.expiresAt.getTime() > now)
    .map((row) => ({
      id: row.id,
      summary: row.summary,
      emailDraft: publicEmailDraft(row.arguments),
    }))
}

export type BatchReview = {
  mode: "reviewed"
  items: { id: string; revision: number | null }[]
}

// Approve or decline everything still waiting from one reply. Each goes
// through the same atomic decision/runner, then confirms this bulk decision
// once. Individual card decisions always get their own confirmation.
export async function decideApprovalBatch(
  userId: string,
  batchId: string,
  decision: "approve" | "deny",
  dispatch: ApprovalDispatch = postChatMessage,
  run?: ApprovalRunner,
  review?: BatchReview
) {
  await expireApprovals(userId)
  const waiting = (await batchItems(userId, batchId)).filter(
    (item) => item.state === "pending"
  )
  if (review) {
    const versions = new Map(
      review.items.map((item) => [item.id, item.revision])
    )
    if (
      versions.size !== review.items.length ||
      waiting.length !== versions.size ||
      waiting.some(
        (item) =>
          versions.get(item.id) !==
          (publicEmailDraft(item.arguments)?.revision ?? null)
      )
    ) {
      return { decided: 0, woke: false as const, refresh: true as const }
    }
  }
  if (!waiting.length) throw new Error("Approval not found")
  let refresh = false
  let decided = 0
  const changed: Awaited<ReturnType<typeof recordApprovalDecision>>[] = []
  let wake: { woke: boolean; inputSeq?: number } = { woke: false }
  try {
    for (const item of waiting) {
      try {
        const result = await recordApprovalDecision(
          userId,
          item.id,
          decision,
          review && publicEmailDraft(item.arguments)
            ? { expectedArguments: item.arguments, arguments: item.arguments }
            : undefined,
          run
        )
        decided++
        changed.push(result)
      } catch (error) {
        if (
          review &&
          error instanceof Error &&
          [
            EMAIL_CHANGED_ERROR,
            APPROVAL_DECIDED_ERROR,
            APPROVAL_EXPIRED_ERROR,
          ].includes(error.message)
        ) {
          refresh = true
          break
        }
        // Decided on another device meanwhile: the rest still go through
        if (
          !(error instanceof Error) ||
          ![APPROVAL_DECIDED_ERROR, APPROVAL_EXPIRED_ERROR].includes(
            error.message
          )
        )
          throw error
      }
    }
  } finally {
    // Even a partially completed bulk operation confirms the decisions saved
    // before a later failure. Already-decided cards are never executed again.
    if (changed.length) {
      const ids = new Set(changed.map(({ approval }) => approval.id))
      const items = (await batchItems(userId, batchId)).filter((item) =>
        ids.has(item.id)
      )
      const first = changed[0].approval
      wake = await wakeAfterDecision(
        first,
        {
          id: approvalMessageId(first.id, decision),
          text: batchDecisionPrompt(items),
          displayPrompt: `${items.length} requests decided`,
        },
        dispatch
      )
    }
  }
  return {
    decided,
    ...(refresh && { refresh: true as const }),
    ...wake,
    ...(changed[0] && { chatId: changed[0].approval.chatId }),
  }
}

// Compare the complete stored call as well as its revision: a concurrent
// save/send/notification decision must never approve unseen content.
export async function saveEmailDraft(
  userId: string,
  approvalId: string,
  revision: number,
  content: EmailContent
) {
  const row = await getApproval(userId, approvalId)
  if (row.state !== "pending") throw new Error(APPROVAL_DECIDED_ERROR)
  const next = editEmailDraft(row.arguments, revision, content)
  const [saved] = await db
    .update(approvals)
    .set({ arguments: next })
    .where(
      and(
        eq(approvals.id, approvalId),
        eq(approvals.userId, userId),
        eq(approvals.state, "pending"),
        gt(approvals.expiresAt, new Date()),
        eq(approvals.arguments, row.arguments)
      )
    )
    .returning()
  if (!saved) throw new Error(EMAIL_CHANGED_ERROR)
  return saved
}
