import { z } from "zod"
import {
  approvalBatchDecisionSchema,
  approvalDecisionSchema,
  approvalRuleRevokeSchema,
  type ApprovalDecision,
  type ApprovalRuleRevoke,
} from "@/db/schema"
import {
  MAX_HELD_APPROVALS_PER_TURN,
  standingRuleAllowed,
} from "@/lib/approval-policy"
import {
  emailDraftActionSchema,
  editEmailDraft,
  publicEmailDraft,
  type EmailDraftAction,
} from "@/lib/email-draft"
import * as approvals from "@/lib/approvals"
import { runApprovedCall } from "@/lib/composio"

// alwaysAllowed: whether "Always allow" can save a rule for this request. When
// false the option acts as a plain approval, so apps should hide it.
export async function listPendingApprovals(userId: string) {
  return (await approvals.listApprovals(userId, { state: "pending" })).map(
    (row) => ({ ...row, alwaysAllowed: standingRuleAllowed(row) })
  )
}

export type PublicApproval = Awaited<
  ReturnType<typeof listPendingApprovals>
>[number]

// The owner's "Always allow" rules, newest first
export function listApprovalRules(userId: string) {
  return approvals.listApprovalRules(userId)
}

export async function revokeApprovalRule(
  userId: string,
  input: ApprovalRuleRevoke
) {
  const { botId, toolSlug } = approvalRuleRevokeSchema.parse(input)
  await approvals.revokeApprovalRule(userId, botId, toolSlug)
  return { revoked: true as const }
}

// Never the owner's ID or the provider's raw result
export async function getApproval(userId: string, approvalId: string) {
  const row = await approvals.getApproval(userId, approvalId)
  return {
    id: row.id,
    botId: row.botId,
    chatId: row.chatId,
    toolkit: row.toolkit,
    toolSlug: row.toolSlug,
    kind: row.kind,
    hostname: row.hostname,
    action: row.action,
    alwaysAllowed: standingRuleAllowed(row),
    // Computer approvals: the server's screenshot when the bot asked, and
    // for a shell step the exact command that will run
    preview: row.preview,
    command:
      row.kind === "computer" && typeof row.arguments.command === "string"
        ? row.arguments.command
        : null,
    arguments: row.arguments,
    summary: row.summary,
    emailDraft: publicEmailDraft(row.arguments),
    // The reply's other requests: cards offer to decide them together while
    // two or more are waiting
    batchId: row.batchId,
    batchPending: await approvals.pendingInBatch(userId, row.batchId),
    state: row.state,
    expiresAt: row.expiresAt,
    decidedAt: row.decidedAt,
    createdAt: row.createdAt,
  }
}

// Approving or declining wakes the bot in the chat that asked. `woke` is false
// when the decision was saved but the bot couldn't be reached.
export async function decideApproval(
  userId: string,
  approvalId: string,
  input: { decision: ApprovalDecision },
  run: approvals.ApprovalRunner = runApprovedCall
) {
  const { decision } = approvalDecisionSchema.parse(input)
  const { approval, woke, ran, inputSeq } = await approvals.decideApproval(
    userId,
    approvalId,
    decision,
    undefined,
    undefined,
    run
  )
  // An approved app action has already run by now: say how it went
  const state = ran ? (ran.ok ? "executed" : "failed") : approval.state
  return {
    state,
    chatId: approval.chatId,
    woke,
    ...(inputSeq !== undefined && { inputSeq }),
  }
}

const batchKey = z.string().min(1).max(256)
const reviewSchema = z.object({
  mode: z.literal("reviewed"),
  items: z
    .array(
      z.object({
        id: batchKey,
        revision: z.number().int().nonnegative().nullable(),
      })
    )
    .min(1)
    .max(100)
    .refine((items) => new Set(items.map((i) => i.id)).size === items.length),
})

const statusIds = z
  .array(z.string().min(1).max(256))
  .min(1)
  .max(MAX_HELD_APPROVALS_PER_TURN)
  .refine((ids) => new Set(ids).size === ids.length)
export async function approvalBatchStatus(
  userId: string,
  batchId: string | null,
  ids: string[]
) {
  return approvals.approvalBatchStatus(
    userId,
    batchKey.nullable().parse(batchId),
    statusIds.parse(ids)
  )
}

export async function reviewApprovalBatch(userId: string, batchId: string) {
  return approvals.reviewBatch(userId, batchKey.parse(batchId))
}

// Approve or decline every request still waiting from one reply. The bot
// gets one combined confirmation.
export async function decideApprovalBatch(
  userId: string,
  batchId: string,
  input: { decision: "approve" | "deny" },
  run: approvals.ApprovalRunner = runApprovedCall,
  review?: approvals.BatchReview
) {
  const { decision } = approvalBatchDecisionSchema.parse(input)
  return approvals.decideApprovalBatch(
    userId,
    review ? batchKey.parse(batchId) : batchId,
    decision,
    undefined,
    run,
    review ? reviewSchema.parse(review) : undefined
  )
}

export async function actOnEmailDraft(
  userId: string,
  approvalId: string,
  value: EmailDraftAction,
  steps?: {
    dispatch?: approvals.ApprovalDispatch
    run?: approvals.ApprovalRunner
  }
) {
  const input = emailDraftActionSchema.parse(value)
  const row = await approvals.getApproval(userId, approvalId)
  if (!publicEmailDraft(row.arguments)) throw new Error("Email draft not found")
  if (input.action === "save") {
    await approvals.saveEmailDraft(
      userId,
      approvalId,
      input.revision,
      input.content
    )
    return { approval: await getApproval(userId, approvalId), woke: true }
  }
  const email =
    input.action === "send"
      ? {
          expectedArguments: row.arguments,
          arguments: editEmailDraft(
            row.arguments,
            input.revision,
            input.content
          ),
        }
      : undefined
  const { woke, inputSeq } = await approvals.decideApproval(
    userId,
    approvalId,
    input.action === "send" ? "approve" : "deny",
    email,
    steps?.dispatch,
    steps ? steps.run : runApprovedCall
  )
  return {
    approval: await getApproval(userId, approvalId),
    woke,
    ...(inputSeq !== undefined && { inputSeq }),
  }
}
