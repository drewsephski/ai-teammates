import { createStepAccounting } from "@/lib/step-accounting"
import { observeModelStep } from "@/lib/model-telemetry"
import {
  hydrateChatAttachments,
  currentChatAttachmentIds,
  resetChatAttachmentInput,
  validateWorkerChatMessages,
  recoverRejectedChatAttachmentInput,
} from "@/lib/chat-attachments"
import * as Sentry from "@sentry/node"
import { idempotencyKeys, metadata, sessions } from "@trigger.dev/sdk"
import { chat } from "@trigger.dev/sdk/ai"
import { and, asc, eq, inArray } from "drizzle-orm"
import { z } from "zod"

import { db } from "@/db"
import { bots as botTable, chatMembers, chats } from "@/db/schema"
import { USAGE_LIMIT_ERROR } from "@/lib/billing"
import { chatTranscriptStorage } from "@/lib/chat-transcript-storage"
import {
  assertWorkerChatSession,
  bindChatSessionStorage,
} from "@/lib/chat-session-context"
import { isModelUnavailable, MODEL_UNAVAILABLE_ERROR } from "@/lib/chat-turn"
import { createHandoffTool, type Handoff } from "@/lib/handoff-tool"
import { anthropicAllowed } from "@/lib/ai-consent-store"
import {
  chatModel,
  chatModelCost,
  followUpModel,
  reportableTurnError,
  reportModelStreamError,
} from "@/lib/model"
import {
  createSandboxTools,
  takeScreenshot,
  type ChatUIMessage,
} from "@/lib/sandbox-tools"
import { chatPreferences, loadMemoryContext, touchMemories } from "@/lib/memory"
import { createMemoryTools } from "@/lib/memory-tools"
import { getUsage, holdUsage, recordUsage, type Usage } from "@/lib/usage"
import { createTeammateConsultation } from "@/lib/teammate-consultation"
import {
  composerInstructions,
  chatClientDataSchema,
  validateMentionRanges,
  resolveMentionedBots,
  type BotMention,
} from "@/lib/composer"
import { createDelegationTools } from "@/lib/team-delegation"
import {
  activeAccounts,
  createApprovalGate,
  createConnectorTools,
} from "@/lib/composio"
import { appIntent, appIntentInstructions } from "@/lib/app-intent"
import { createAppCatalogTools } from "@/lib/app-catalog-tools"
import { findApps, prepareAppConnection } from "@/lib/app-catalog"
import { createRoutineTools } from "@/lib/routine-tools"
import {
  createRoutine,
  deleteRoutine,
  listRoutines,
  addRoutineRunSpend,
  recordRoutineRunOutcome,
  savedTimeZone,
  updateRoutine,
  userTimeZone,
} from "@/lib/routines"
import {
  parseRoutineRunIdentity,
  routineClock,
  unattendedOrigin,
} from "@/lib/routine-policy"
import {
  CONTINUATION_DELAY,
  continuationDepth,
  continuationMessageId,
  rootMessageId,
  shouldContinueTurn,
  stepWaitsForPerson,
  TURN_STEP_LIMIT,
  TURN_TIME_LIMIT_MS,
} from "@/lib/turn-continuation"
import {
  createTurnCredit,
  settleTurnCredit,
} from "@/lib/turn-credit-settlement"
import {
  formatBudget,
  formatSpend,
  LOOP_STEP_LIMIT,
  priorTaskSpend,
  repeatedSteps,
  taskBudgetReached,
  turnFailed,
  type TurnUsage,
} from "@/lib/turn-spend"
import {
  decisionApprovalId,
  previousReportInstructions,
  routineRunHistory,
} from "@/lib/routine-history"
import { continueTurn } from "@/trigger/continuation"
import { compactChatHistory } from "@/lib/chat-context-compaction"
import {
  approvalOrigin,
  approvalOrigins,
  completeComputerApproval,
  declinedFor,
  readComputerApproval,
  requestApproval,
  spendComputerApproval,
} from "@/lib/approvals"
import {
  COMPUTER_ACCOUNT,
  COMPUTER_TOOLKIT,
  computerApprovalSlug,
  computerRefusalMessage,
  DECLINED_ERROR,
  GUARD_RESERVE,
  GUARD_TURN_BUDGET,
  type DeclinedAction,
} from "@/lib/computer-approval-policy"
import {
  createComputerApprovalTools,
  createComputerGate,
  type ComputerApprovalStore,
} from "@/lib/computer-approval-tools"
import { checkComputerGesture } from "@/lib/computer-guard"
import type { Sandbox } from "@e2b/desktop"
import { withComputer } from "@/lib/e2b"
import {
  computerTimeUsedUpMessage,
  FREE_COMPUTER_CALLS_PER_TURN,
  LOW_ALLOWANCE_SECONDS,
} from "@/lib/sandbox-policy"
import { MAX_HELD_APPROVALS_PER_TURN } from "@/lib/approval-policy"
import { recordActivity } from "@/lib/notify"
import { ownerEmailAddresses } from "@/lib/owner-email"
import { createBotSetupTools, botSetupMessageId } from "@/lib/bot-setup-tools"
import { configureBotProfile } from "@/lib/bot-profile"
import { buildChatInstructions } from "@/lib/chat-instructions"
import {
  parseScreenRead,
  READ_TIMEOUT_MS,
  screenReaderCommand,
} from "@/lib/screen-reader"
import {
  authorizeFantasyLineup,
  fantasySettingsInstructions,
  readFantasySettings,
  saveDetectedTeam,
} from "@/lib/fantasy-football-store"
import { createFantasyFootballTools } from "@/lib/fantasy-football-tools"
import { assertComputerLoginReady } from "@/lib/computer-login-policy"
import { chatPreview } from "@/lib/chat-preview"
import {
  acquireComputerLease,
  computerLeaseHeld,
  ensureAccountComputer,
  pauseComputerIfLowAllowance,
  releaseComputerLease,
  renewComputerLease,
} from "@/lib/account-computer"
import { busyResult } from "@/lib/computer-lease-policy"
import { getBotUsage } from "@/lib/teammates"
import { createFirecrawlClient } from "@/lib/firecrawl"
import { createTavilyClient, tavilyCost } from "@/lib/tavily"
import { createWebTools } from "@/lib/web-tools"
import { createContextDevClient, contextDevCost } from "@/lib/context-dev"
import { createSocialTools, researchToolsForRun } from "@/lib/social-tools"
import { createSecretTools } from "@/lib/secret-tools"
import { hasUserSecret, loadUserSecretEnv } from "@/lib/user-secrets"
import { isChatGPTSelected } from "@/lib/chatgpt-connection"
import { chatGPTModelForUser } from "@/lib/chatgpt-model"
import { canFundFollowUps, canSuggestFollowUps } from "@/lib/chat-follow-ups"
import { generateChatFollowUps } from "@/lib/generate-chat-follow-ups"
import {
  appModelCost,
  canUseAI,
  CHATGPT_LIMIT_ERROR,
  CHATGPT_RECONNECT_ERROR,
  CHATGPT_REQUEST_ERROR,
} from "@/lib/chatgpt-policy"

// A chat's bots and the one answering this turn. No session here: the chat's
// owner was checked when the session started; every callback ID is bound to
// that trusted session before loading it. botId comes from the browser, so
// it only ever picks among the chat's own members; without one the first answers.
async function getChatBots(chatId: string, botId?: string) {
  assertWorkerChatSession(chatId)
  const row = await db.query.chats.findFirst({
    where: eq(chats.id, chatId),
    with: {
      members: {
        orderBy: [asc(chatMembers.joinedAt), asc(chatMembers.botId)],
        with: { bot: true },
      },
    },
  })

  const bots = row?.members.map((member) => member.bot) ?? []
  const bot = bots.find((bot) => bot.id === botId) ?? bots[0]
  if (!row || !bot) throw new Error("Bot is not in this chat")

  return { chat: row, bots, bot }
}

const turnModelUsage = chat.local<{
  cost: number
  webCost: number
  consultationCost: number
  // Model cost already written to this turn's usage hold
  held: number
  // The account's AI allowance left after every running turn's holds
  remaining: number
  approvalRequested: boolean
  waitingForPerson: boolean
  // App approvals held this reply, and whether the reply must stop for one:
  // a computer step, or the batch is full
  heldApprovals: number
  stopForApproval: boolean
  // What the owner declined, when this turn is their decline (looked up in
  // the database): no new approval may be asked for in it
  declined: DeclinedAction[]
  // Spent on the computer guard's checks, already recorded
  guardCost: number
  computerCalls: number
  // Spent on follow-up suggestions, already recorded
  followUpCost: number
  // What each step spent, in order, and the total when the last one ended
  stepSpends: number[]
  spentAtStep: number
  // Why the reply stopped early, and how many identical steps ended a loop
  stop?: TurnUsage["stop"]
  repeated: number
  // The answering bot's limit per task, and what the task spent in the
  // turns before this one when this turn continues it
  budget: number | null
  priorSpend: number
  // Given back for this reply, once recorded
  credit: ReturnType<typeof createTurnCredit>
  userId?: string
  // The message that started the task this turn works on. An approval's wake
  // carries on the task that asked, so a routine run follows its approvals.
  originMessageId?: string
  userMessageIds: string[]
  tier?: "free" | "paid"
  // Whose computer lease this turn may hold, so the release never depends on
  // the chat still existing
  computerOwner?: string
  // The bot that held the computer when this turn's tool gave up waiting
  computerBusy?: string
  // The turn stopped at TURN_STEP_LIMIT or TURN_TIME_LIMIT_MS, or because it
  // spent what was left, and why its last step ended
  capReached: boolean
  spendCapReached: boolean
  lastFinishReason?: string
  startedAt: number
  messageId: string
  usageKey: string
  chatgpt: boolean
  // The owner accepted an AI permission that names Anthropic (v3 or later).
  // Read once per turn; every app-funded call in the turn follows it.
  anthropic: boolean
  composerText: string
  mentions: BotMention[]
  followUps?: { signal: AbortSignal; anthropic: boolean }
}>({
  id: "chat-turn-model-cost",
})

// What the reply has spent of the Krafty allowance so far
function turnSpend() {
  return (
    turnModelUsage.cost +
    turnModelUsage.webCost +
    turnModelUsage.consultationCost +
    turnModelUsage.guardCost +
    turnModelUsage.followUpCost
  )
}

// Gives back, once, what a failed reply spent or what a loop's repeats
// spent, then shows the reply's spend on it when it can. The credit is
// recorded before it's shown, so a reply never claims one the ledger lacks.
async function settleTurnUsage({
  failed,
  write,
}: {
  failed: boolean
  write?: (usage: TurnUsage) => unknown
}) {
  const spent = turnSpend()
  const { usageKey, credit } = turnModelUsage
  try {
    await settleTurnCredit(
      credit,
      {
        userId: turnModelUsage.userId,
        usageKey,
        spent,
        failed,
        repeated: turnModelUsage.stop === "loop" ? turnModelUsage.repeated : 0,
        stepSpends: turnModelUsage.stepSpends,
      },
      recordUsage,
      write ? "receipt" : "completion"
    )
  } catch (error) {
    Sentry.captureException(error, {
      extra: { usageKey, credit: credit.entry && -credit.entry.amount },
    })
  }

  if (!write || (spent <= 0 && !turnModelUsage.stop)) return
  try {
    write({
      spent,
      credited: credit.credited,
      chatgpt: turnModelUsage.chatgpt,
      failed,
      ...(turnModelUsage.stop && { stop: turnModelUsage.stop }),
      ...(turnModelUsage.budget && { budget: turnModelUsage.budget }),
    })
  } catch (error) {
    // Showing the spend is a courtesy; the ledger already has it
    Sentry.logger.warn("Turn usage not shown", {
      "error.type": error instanceof Error ? error.name : "UnknownError",
    })
  }
}

// The transcript is kept per chatId in Neon (lib/chat-transcript-storage.ts),
// not in Trigger.dev's snapshot, so it is deleted with the chat
export const chatAgent = chat
  .withUIMessage<ChatUIMessage>()
  .withClientData({ schema: chatClientDataSchema })
  .agent({
    id: "chat",
    storage: bindChatSessionStorage(chatTranscriptStorage),
    // Messages reach Trigger.dev's input stream sealed with the chat's key
    // (lib/chat-content-seal.ts). Open them first: this runs before the
    // runtime accumulates, stores or converts them for the model.
    onValidateMessages: ({ chatId, messages }) =>
      validateWorkerChatMessages(chatId, messages),
    uiMessageStreamOptions: {
      // SDK 7.1 otherwise permits tool errors to retain the model's raw text.
      redactToolErrors: true,
      onError: (error) => {
        if (isModelUnavailable(error)) return MODEL_UNAVAILABLE_ERROR
        // A computer step the gate refused on purpose says why on its card
        const refusal = computerRefusalMessage(error)
        if (refusal) return refusal
        const message = error instanceof Error ? error.message : ""
        return [
          USAGE_LIMIT_ERROR,
          CHATGPT_LIMIT_ERROR,
          CHATGPT_RECONNECT_ERROR,
          CHATGPT_REQUEST_ERROR,
        ].includes(message)
          ? message
          : "Couldn’t complete the reply. Please try again."
      },
    },
    onBoot: () => {
      turnModelUsage.init({
        cost: 0,
        webCost: 0,
        consultationCost: 0,
        held: 0,
        remaining: Infinity,
        approvalRequested: false,
        waitingForPerson: false,
        heldApprovals: 0,
        stopForApproval: false,
        declined: [],
        guardCost: 0,
        computerCalls: 0,
        followUpCost: 0,
        stepSpends: [],
        spentAtStep: 0,
        repeated: 0,
        budget: null,
        priorSpend: 0,
        credit: createTurnCredit(),
        capReached: false,
        spendCapReached: false,
        startedAt: Date.now(),
        messageId: "",
        userMessageIds: [],
        usageKey: "",
        chatgpt: false,
        anthropic: false,
        composerText: "",
        mentions: [],
      })
    },
    onTurnStart: ({ chatId, uiMessages, runId, turn }) => {
      assertWorkerChatSession(chatId)
      turnModelUsage.usageKey = `ai:${runId}:${turn}`
      turnModelUsage.cost = 0
      turnModelUsage.webCost = 0
      turnModelUsage.consultationCost = 0
      turnModelUsage.held = 0
      turnModelUsage.remaining = Infinity
      turnModelUsage.approvalRequested = false
      turnModelUsage.waitingForPerson = false
      turnModelUsage.heldApprovals = 0
      turnModelUsage.stopForApproval = false
      turnModelUsage.declined = []
      turnModelUsage.guardCost = 0
      turnModelUsage.computerCalls = 0
      turnModelUsage.followUpCost = 0
      turnModelUsage.stepSpends = []
      turnModelUsage.spentAtStep = 0
      turnModelUsage.stop = undefined
      turnModelUsage.repeated = 0
      turnModelUsage.budget = null
      turnModelUsage.priorSpend = 0
      turnModelUsage.credit = createTurnCredit()
      turnModelUsage.userId = undefined
      turnModelUsage.originMessageId = undefined
      turnModelUsage.tier = undefined
      turnModelUsage.computerOwner = undefined
      turnModelUsage.computerBusy = undefined
      turnModelUsage.capReached = false
      turnModelUsage.spendCapReached = false
      turnModelUsage.lastFinishReason = undefined
      turnModelUsage.startedAt = Date.now()
      turnModelUsage.chatgpt = false
      turnModelUsage.anthropic = false
      turnModelUsage.followUps = undefined
      const users = uiMessages.filter((message) => message.role === "user")
      turnModelUsage.userMessageIds = users.map((message) => message.id)
      const latest = users.at(-1)
      if (!latest) throw new Error("No task to delegate")
      turnModelUsage.messageId = latest.id
      turnModelUsage.originMessageId = rootMessageId(latest.id)
      turnModelUsage.composerText = latest.parts
        .flatMap((part) => (part.type === "text" ? [part.text] : []))
        .join("\n")
      turnModelUsage.mentions = validateMentionRanges(
        turnModelUsage.composerText,
        latest.metadata?.mentions
      )
      // A task cut off at a cap carries its spend into the turn that
      // continues it, so a limit per task holds across them
      if (continuationDepth(latest.id) > 0)
        turnModelUsage.priorSpend = priorTaskSpend(
          uiMessages,
          rootMessageId(latest.id)
        )
    },
    // Declared here so screenshots stay images when earlier turns are replayed
    tools: async ({ chatId, clientData }) => {
      resetChatAttachmentInput()
      const {
        chat: { kind, userId },
        bots,
        bot,
      } = await getChatBots(chatId, clientData?.botId)

      // These reads only depend on the bound chat and its selected member.
      const [plan, fantasy, session, { memoryOn }] = await Promise.all([
        getUsage(userId),
        readFantasySettings(userId, bot.id),
        sessions.retrieve(chatId),
        chatPreferences(userId, chatId),
      ])

      // Whoever holds the turn; a handoff moves it, and the sandbox tools with it
      let current = bot
      const held = new Set([bot.id])

      // Asked before every tool call, so a yes is kept for a minute
      let checkedAt = 0
      let screenViewed = false
      const getComputerId = async (holdMs?: number) => {
        if (
          plan.tier === "free" &&
          ++turnModelUsage.computerCalls > FREE_COMPUTER_CALLS_PER_TURN
        )
          throw new Error(
            `The free plan allows ${FREE_COMPUTER_CALLS_PER_TURN} computer steps per reply. Stop using the computer now and report what you've done so far.`
          )
        // Free and gifted allowances can be short. Gifts can also be revoked.
        if (
          plan.tier === "free" ||
          plan.gift ||
          Date.now() - checkedAt > 60_000
        ) {
          const usage = await getUsage(userId)
          if (
            !usage ||
            usage.remaining.sandbox <= 0 ||
            (plan.gift && usage.tier === "free")
          ) {
            Sentry.logger.warn("Sandbox tool blocked: usage limit reached", {
              "chat.id": chatId,
              "user.id": userId,
              "bot.id": current.id,
              "usage.kind": "sandbox",
            })
            throw new Error(computerTimeUsedUpMessage(plan.tier))
          }
          checkedAt = Date.now()
        }

        // One computer per account: this turn takes, or renews, the lease
        // on every call and waits up to a minute for another turn's. Marked
        // first: the UPDATE may commit even if its reply is lost, and
        // releasing a lease this turn doesn't hold is a no-op.
        turnModelUsage.computerOwner = userId
        const lease = await acquireComputerLease(
          userId,
          {
            runKey: turnModelUsage.usageKey,
            botId: current.id,
            chatId,
          },
          { holdMs }
        )
        if (!lease.ok) {
          turnModelUsage.computerBusy = lease.heldBy.name
          return busyResult(lease.heldBy.name)
        }
        // A turn reports the computer as busy only if its last try was
        turnModelUsage.computerBusy = undefined
        // A reset changes the ID while this durable turn/session may survive.
        return ensureAccountComputer(userId, undefined, {
          runKey: turnModelUsage.usageKey,
        })
      }
      // Committing computer steps wait for the owner (lib/computer-approval-tools.ts)
      const computerApprovals: ComputerApprovalStore = {
        request: async ({ action, summary, hostname, command, preview }) => {
          if (turnModelUsage.declined.length) throw new Error(DECLINED_ERROR)
          const row = await requestApproval({
            userId,
            botId: current.id,
            chatId,
            kind: "computer",
            toolkit: COMPUTER_TOOLKIT,
            toolSlug: computerApprovalSlug(action),
            accountId: COMPUTER_ACCOUNT,
            arguments: { hostname, action, ...(command && { command }) },
            summary,
            hostname,
            action,
            preview,
            originMessageId: turnModelUsage.originMessageId,
          })
          turnModelUsage.approvalRequested = true
          // A computer step depends on the screen as it is now
          turnModelUsage.stopForApproval = true
          return { approvalId: row.id, summary }
        },
        read: (approvalId) =>
          readComputerApproval(userId, current.id, chatId, approvalId),
        spend: (approvalId, options) =>
          spendComputerApproval(
            userId,
            current.id,
            chatId,
            approvalId,
            options
          ),
        complete: completeComputerApproval,
      }
      // The browser's current document URL, from the desktop's accessibility
      // tree: server-owned evidence of where the browser really is
      const readBrowserUrl = async (sandbox: Sandbox) => {
        const screen = await sandbox.getScreenSize()
        const result = await sandbox.commands.run(screenReaderCommand(screen), {
          timeoutMs: READ_TIMEOUT_MS,
        })
        const read = parseScreenRead(result.stdout)
        return "error" in read ? null : read.url
      }
      const computerGate = createComputerGate({
        store: computerApprovals,
        authorizeLineup: (verdict, sandbox) =>
          authorizeFantasyLineup(userId, current.id, verdict, () =>
            readBrowserUrl(sandbox)
          ),
        takeScreenshot,
        windowTitle: async (sandbox) =>
          (
            await sandbox.commands.run(
              "xdotool getactivewindow getwindowname",
              { timeoutMs: 3000 }
            )
          ).stdout.trim() || undefined,
        declined: () => turnModelUsage.declined,
        // The guard is app-funded on every plan and counts against the
        // Krafty allowance, like web search
        canCheck: () =>
          turnModelUsage.guardCost < GUARD_TURN_BUDGET &&
          Math.min(
            plan.remaining.ai - turnModelUsage.guardCost,
            turnModelUsage.remaining
          ) -
            (turnModelUsage.cost - turnModelUsage.held) >=
            GUARD_RESERVE,
        check: ({ toolCallId, ...input }) =>
          checkComputerGesture({
            ...input,
            anthropic: turnModelUsage.anthropic,
            onUsage: async (usage, modelId) => {
              const cost = chatModelCost(usage, modelId)
              if (cost <= 0) return
              await recordUsage([
                {
                  userId,
                  kind: "ai",
                  amount: cost,
                  idempotencyKey: `${turnModelUsage.usageKey}:guard:${toolCallId}`,
                },
              ])
              turnModelUsage.guardCost += cost
            },
          }),
      })
      const computerApprovalTools = createComputerApprovalTools(
        computerApprovals,
        {
          gate: computerGate,
          screenViewed: () => screenViewed,
          declined: () => turnModelUsage.declined,
          preview: async () => {
            const computer = await getComputerId()
            if (typeof computer !== "string") return undefined
            return withComputer(computer, takeScreenshot)
          },
        }
      )
      const sandboxTools = createSandboxTools(getComputerId, computerGate, {
        onScreenViewed: () => {
          screenViewed = true
        },
        // The lease lapses two minutes after the last call ends, never sooner
        afterCall: () => renewComputerLease(userId, turnModelUsage.usageKey),
        // A person taking the computer changes the lease key. Cancel is not
        // what stops a click or a command that has already started.
        stillHeld: async () => {
          try {
            return await computerLeaseHeld(userId, turnModelUsage.usageKey)
          } catch {
            return false
          }
        },
        // Saved API keys are environment variables in bash, and redacted
        // from everything the model reads back
        secretEnv: () => loadUserSecretEnv(userId),
      })
      // Keys for the computer's commands, asked for with a private card
      const secretTools = createSecretTools({
        hasSecret: (name) => hasUserSecret(userId, name),
      })
      // Fantasy Coach saves the team the browser is on; other bots have no
      // lineup settings and no such tool
      const fantasyTools = fantasy
        ? createFantasyFootballTools({
            readPageUrl: async () => {
              const computer = await getComputerId()
              if (typeof computer !== "string") return null
              return withComputer(computer, readBrowserUrl).catch(() => null)
            },
            saveTeam: (pageUrl, teamName) =>
              saveDetectedTeam(userId, current.id, pageUrl, teamName),
          })
        : {}

      const teamTools = createDelegationTools({
        userId,
        chatId,
        sourceName: bot.name,
        messageId: () => turnModelUsage.messageId,
      })
      const consultationTools = createTeammateConsultation({
        userId,
        chatId,
        sourceBotId: bot.id,
        usageKey: () => turnModelUsage.usageKey,
        // getUsage already counts the held part of this turn's cost
        unrecordedCost: () => turnModelUsage.cost - turnModelUsage.held,
        onCost: (cost) => {
          turnModelUsage.consultationCost += cost
        },
        anthropic: () => turnModelUsage.anthropic,
      })
      const sourceConfig = session.metadata?.forYou
      const source =
        sourceConfig === undefined
          ? undefined
          : z
              .object({
                toolkit: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,99}$/),
                accountId: z.string().min(1).max(200),
              })
              .parse(sourceConfig)
      // External writes wait for the owner (lib/approvals.ts)
      const approvalGate = createApprovalGate({
        userId,
        chatId,
        botId: () => current.id,
        originMessageId: () => turnModelUsage.originMessageId,
        batchId: () =>
          turnModelUsage.usageKey.replace(/^ai:/, "").replace(":", "-"),
      })
      const connectorTools = process.env.COMPOSIO_API_KEY
        ? createConnectorTools(userId, {
            ...(source && {
              accountBindings: { [source.toolkit]: source.accountId },
            }),
            timeZone: () => savedTimeZone(userId),
            canScan: () =>
              Date.now() - turnModelUsage.startedAt < TURN_TIME_LIMIT_MS &&
              !turnModelUsage.stopForApproval &&
              !turnModelUsage.spendCapReached &&
              !taskBudgetReached(
                turnModelUsage.budget,
                turnModelUsage.priorSpend + turnSpend()
              ),
            approvals: {
              ...approvalGate,
              request: async (call) => {
                if (turnModelUsage.declined.length)
                  throw new Error(DECLINED_ERROR)
                if (turnModelUsage.heldApprovals >= MAX_HELD_APPROVALS_PER_TURN)
                  throw new Error(
                    `${MAX_HELD_APPROVALS_PER_TURN} actions are already waiting for the owner from this reply. Stop now and tell them; prepare the rest after they decide.`
                  )
                const held = await approvalGate.request(call)
                turnModelUsage.approvalRequested = true
                if (
                  ++turnModelUsage.heldApprovals >= MAX_HELD_APPROVALS_PER_TURN
                )
                  turnModelUsage.stopForApproval = true
                return held
              },
            },
          })
        : {}
      // The whole catalog, so the bot can offer a connect card for any app
      const catalogTools = process.env.COMPOSIO_API_KEY
        ? createAppCatalogTools((input) => findApps(userId, input))
        : {}
      // Routines report into this chat, as the bot holding the turn
      // Only while the owner is in the conversation: an unattended turn reads
      // untrusted email and web content, which must not be able to schedule
      // recurring work or switch the owner's routines off. A bot changes only
      // its own routines.
      const attended = () => {
        if (unattendedOrigin(turnModelUsage.messageId))
          throw new Error(
            "Routines can only be changed while the owner is in the chat. Mention the change in your report instead."
          )
      }
      const routineTools = createRoutineTools({
        timezone: () => userTimeZone(userId),
        list: () => listRoutines(userId),
        create: ({ requestId, ...input }) => {
          attended()
          return createRoutine(
            userId,
            { ...input, botId: current.id, requestId },
            { chatId }
          )
        },
        update: (routineId, patch) => {
          attended()
          return updateRoutine(userId, routineId, patch, { botId: current.id })
        },
        remove: (routineId) => {
          attended()
          return deleteRoutine(userId, routineId, { botId: current.id })
        },
      })
      // Web, review and social data billed to the allowance: checked before
      // each request, recorded per tool call under the provider's own key
      // prefix, and added to the turn's spend so the stop condition sees it
      const meteredWeb = (
        price: (credits: number) => number,
        kind: string
      ) => ({
        beforeRequest: async (maxCredits: number) => {
          const usage = await getUsage(userId)
          if (
            usage.remaining.ai - (turnModelUsage.cost - turnModelUsage.held) <
            price(maxCredits)
          )
            throw new Error(USAGE_LIMIT_ERROR)
        },
        onUsage: async (credits: number, toolCallId: string) => {
          const cost = price(credits)
          if (cost === 0) return
          await recordUsage([
            {
              userId,
              kind: "ai",
              amount: cost,
              idempotencyKey: `${turnModelUsage.usageKey}:${kind}:${toolCallId}`,
            },
          ])
          turnModelUsage.webCost += cost
        },
      })
      const contextDev = process.env.CONTEXT_DEV_API_KEY?.trim()
        ? createContextDevClient(meteredWeb(contextDevCost, "context"))
        : undefined
      const webTools = process.env.TAVILY_API_KEY?.trim()
        ? createWebTools(
            createTavilyClient(meteredWeb(tavilyCost, "web")),
            // App-funded and free to the person, on every plan
            process.env.FIRECRAWL_API_KEY?.trim()
              ? createFirecrawlClient()
              : undefined,
            contextDev
          )
        : {}
      // Every plan, like web research
      const socialTools = contextDev ? createSocialTools(contextDev) : {}
      const setupTools = createBotSetupTools(
        (profile) => configureBotProfile(userId, current.id, profile),
        {
          prepareComputerLogin: async () => {
            assertComputerLoginReady({
              remainingSeconds: (await getUsage(userId)).remaining.sandbox,
              screenViewed,
              tier: plan.tier,
            })
            const computer = await getComputerId()
            if (typeof computer !== "string")
              throw new Error(
                `${computer.heldBy} is using the computer right now. Try the sign-in again once it's free.`
              )
          },
          ...(process.env.COMPOSIO_API_KEY && {
            prepareAppConnection: (app) => prepareAppConnection(userId, app),
          }),
          computerAvailable: plan.remaining.sandbox > 0,
        }
      )
      // Every plan; none at all when memory is off or the chat is temporary
      const memoryTools = memoryOn
        ? createMemoryTools({
            userId,
            chatId,
            getBotId: () => current.id,
            free: plan.tier === "free",
          })
        : {}
      const computerTools = {
        ...sandboxTools,
        ...computerApprovalTools,
        ...secretTools,
        ...fantasyTools,
      }
      const sharedTools = {
        ...computerTools,
        ...memoryTools,
        ...teamTools,
        ...consultationTools,
        ...connectorTools,
        ...catalogTools,
        ...webTools,
        ...socialTools,
        ...setupTools,
        ...routineTools,
      }
      // The free plan gets the computer for its monthly allowance; teammates,
      // consultation and handoffs stay paid
      if (plan.tier === "free")
        return {
          ...(plan.remaining.sandbox > 0 && computerTools),
          ...connectorTools,
          ...catalogTools,
          ...webTools,
          ...socialTools,
          ...setupTools,
          ...memoryTools,
          ...routineTools,
        }
      if (kind !== "group") return sharedTools

      return {
        ...sharedTools,
        ...createHandoffTool((botId) => {
          const target = bots.find((bot) => bot.id === botId)
          if (!target) throw new Error("No teammate in this chat has that id.")
          // Keeps a request from bouncing between bots
          if (held.has(target.id)) {
            Sentry.logger.warn("Handoff refused: teammate already had it", {
              "chat.id": chatId,
              "user.id": userId,
              "bot.id": current.id,
              "handoff.bot.id": target.id,
            })
            throw new Error(
              `${target.name} already had this request. Answer it yourself.`
            )
          }

          Sentry.logger.info("Chat turn handed off", {
            "chat.id": chatId,
            "user.id": userId,
            "bot.id": current.id,
            "handoff.bot.id": target.id,
            "handoff.count": held.size,
          })

          current = target
          held.add(target.id)
          metadata.set("botId", target.id)
          return { botId: target.id, name: target.name }
        }),
      }
    },
    onBeforeTurnComplete: async ({
      chatId,
      responseMessage,
      uiMessages,
      stopped,
      error,
      finishReason,
      writer,
    }) => {
      assertWorkerChatSession(chatId)
      await suggestFollowUps()
      // After the suggestions, which count toward what the reply spent
      await settleTurnUsage({
        failed: turnFailed({ error, refused: false, stopped, finishReason }),
        write: (usage) =>
          responseMessage &&
          writer.write({
            type: "data-turnUsage",
            id: `turn-usage:${responseMessage.id}`,
            data: usage,
          }),
      })

      async function suggestFollowUps() {
        const config = turnModelUsage.followUps
        if (
          !config ||
          turnModelUsage.waitingForPerson ||
          turnModelUsage.spendCapReached ||
          stopped ||
          error ||
          finishReason !== "stop" ||
          config.signal.aborted ||
          !canSuggestFollowUps(responseMessage) ||
          !canFundFollowUps({
            budget: turnModelUsage.budget,
            priorSpend: turnModelUsage.priorSpend,
            currentSpend: turnSpend(),
            stopped: Boolean(turnModelUsage.stop),
            // An approval can resume an unattended routine.
            routine:
              unattendedOrigin(
                turnModelUsage.originMessageId ?? turnModelUsage.messageId
              ) === "routine",
          })
        )
          return

        try {
          const handoff = responseMessage?.parts.findLast(
            (part) =>
              part.type === "tool-handoff" && part.state === "output-available"
          )
          const authorId =
            handoff?.type === "tool-handoff" &&
            handoff.state === "output-available"
              ? handoff.output.botId
              : responseMessage?.metadata?.botId
          const userId = turnModelUsage.userId
          if (!userId) return
          const [{ chat: row, bot }, currentUsage] = await Promise.all([
            getChatBots(chatId, authorId),
            getUsage(userId),
          ])
          if (row.userId !== userId) return
          const suggest = async () => {
            // Leave room for this bounded auxiliary call; never spend a depleted
            // Krafty allowance. Recommendations use app funding even on a ChatGPT plan.
            // getUsage already counts the turn's held cost.
            const unrecordedCost = turnModelUsage.cost - turnModelUsage.held
            if (currentUsage.remaining.ai - unrecordedCost < 10_000) return
            const suggestions = await generateChatFollowUps({
              signal: config.signal,
              model: followUpModel({ anthropic: config.anthropic }),
              messages: uiMessages,
              profile: `${bot.name}: ${bot.job}\n${bot.instructions ?? ""}`,
              capabilities: {
                computer:
                  currentUsage.tier === "paid" &&
                  currentUsage.remaining.sandbox > 0,
                connectedApps: !!process.env.COMPOSIO_API_KEY,
                webSearch: !!process.env.TAVILY_API_KEY?.trim(),
              },
              onUsage: async (usage, modelId) => {
                const cost = chatModelCost(usage, modelId)
                if (cost > 0) {
                  await recordUsage([
                    {
                      userId: row.userId,
                      kind: "ai",
                      amount: cost,
                      idempotencyKey: `${turnModelUsage.usageKey}:follow-ups`,
                    },
                  ])
                  turnModelUsage.followUpCost += cost
                }
              },
            })
            if (!suggestions.length || config.signal.aborted) return
            writer.write({
              type: "data-followUps",
              id: `follow-ups:${responseMessage?.id}`,
              data: { botId: bot.id, suggestions },
            })
          }
          await suggest()
        } catch (error) {
          // Suggestions are optional. Their failure must never fail a completed reply.
          Sentry.logger.warn("Chat follow-up suggestions unavailable", {
            "chat.id": chatId,
            "error.type": error instanceof Error ? error.name : "UnknownError",
          })
        }
      }
    },
    // Fires for stopped and failed turns too, which spent tokens all the same
    onTurnComplete: async ({
      chatId,
      runId,
      turn,
      usage,
      error,
      responseMessage,
      stopped,
      finishReason,
    }) => {
      assertWorkerChatSession(chatId)
      if (await recoverRejectedChatAttachmentInput()) return
      const refused =
        error instanceof Error && error.message === USAGE_LIMIT_ERROR
      const failed = turnFailed({ error, refused, stopped, finishReason })

      // A failed turn leaves the run alive, so the global onFailure never sees it
      if (error && !refused) {
        Sentry.captureException(reportableTurnError(error), {
          tags: { "trigger.task": "chat", "trigger.run": runId },
          extra: { chatId, turn },
        })
      }

      // Free the computer for the person's other bots right away, before
      // anything else here can fail, even if the chat was deleted meanwhile
      if (turnModelUsage.computerOwner)
        await releaseComputerLease(
          turnModelUsage.computerOwner,
          `ai:${runId}:${turn}`
        ).catch((leaseError: unknown) =>
          Sentry.captureException(leaseError, { extra: { chatId, turn } })
        )
      // Don't let an idle computer run down a small allowance: free computers
      // pause when the turn ends, others when they're nearly out of time
      if (turnModelUsage.computerOwner)
        await pauseComputerIfLowAllowance(turnModelUsage.computerOwner, {
          thresholdSeconds:
            turnModelUsage.tier === "free" ? Infinity : LOW_ALLOWANCE_SECONDS,
        }).catch((pauseError: unknown) =>
          Sentry.captureException(pauseError, { extra: { chatId, turn } })
        )

      const preview = chatPreview(
        responseMessage?.parts
          .flatMap((part) =>
            part.type === "text"
              ? [part.text]
              : part.type === "tool-askUser" &&
                  part.state === "output-available"
                ? [part.output.question]
                : part.type === "tool-requestSecret" &&
                    part.state === "output-available" &&
                    part.output.state === "requested"
                  ? [`Needs ${part.output.label}`]
                  : []
          )
          .join(" ") ?? ""
      ).slice(0, 160)
      // Return the live owner from the preview write itself.
      const [row] = preview
        ? await db
            .update(chats)
            .set({ lastMessageAt: new Date(), lastMessagePreview: preview })
            .where(eq(chats.id, chatId))
            .returning({ userId: chats.userId })
        : await db
            .select({ userId: chats.userId })
            .from(chats)
            .where(eq(chats.id, chatId))

      // A failed turn arrives without `usage`, but its steps spent all the same
      if (row && turnModelUsage.cost > 0) {
        await recordUsage([
          {
            userId: row.userId,
            kind: "ai",
            amount: turnModelUsage.cost,
            idempotencyKey: `ai:${runId}:${turn}`,
          },
        ])
      }
      // Recover a missed or unacknowledged credit. A late refund affects
      // the ledger and routine spend, never a receipt already emitted.
      if (row)
        await settleTurnUsage({ failed }).catch((creditError: unknown) =>
          Sentry.captureException(creditError, { extra: { chatId, turn } })
        )
      // A routine run's history shows what all of its turns spent
      if (row)
        await addRoutineRunSpend(
          row.userId,
          turnModelUsage.originMessageId,
          `ai:${runId}:${turn}`,
          turnSpend() - turnModelUsage.credit.credited
        ).catch((spendError: unknown) =>
          Sentry.captureException(spendError, { extra: { chatId, turn } })
        )

      // A task cut off by the step or time cap carries on in a new turn, so
      // long work doesn't stop midway. The next turn re-checks the allowance
      // itself; this check only avoids posting a turn that would be refused.
      let continuing = false
      if (row && turnModelUsage.capReached) {
        const after = await getUsage(row.userId).catch(
          (usageError: unknown) => {
            Sentry.captureException(usageError, { extra: { chatId, turn } })
            return undefined
          }
        )
        continuing =
          !!after &&
          shouldContinueTurn({
            capReached: turnModelUsage.capReached,
            lastFinishReason: turnModelUsage.lastFinishReason,
            failed,
            stopped,
            approvalRequested: turnModelUsage.approvalRequested,
            waitingForPerson: turnModelUsage.waitingForPerson,
            // Out of allowance, at the bot's limit per task, or in a loop
            spendCapReached:
              turnModelUsage.spendCapReached || !!turnModelUsage.stop,
            computerBusy: !!turnModelUsage.computerBusy,
            allowanceLeft:
              (turnModelUsage.chatgpt || after.remaining.ai > 0) &&
              // Computer work can't go on without computer time
              (turnModelUsage.computerCalls === 0 ||
                after.remaining.sandbox > 0),
            free: after.tier === "free",
            messageId: turnModelUsage.messageId,
            responsePartTypes:
              responseMessage?.parts.map((part) => part.type) ?? [],
          })
      }
      if (continuing) {
        // Posted from its own task once this run has exited, because a
        // message that arrives while the run is alive doesn't boot the next
        const messageId = continuationMessageId(turnModelUsage.messageId)
        continuing = await continueTurn
          .trigger(
            {
              chatId,
              previousRunId: runId,
              messageId,
              botId: responseMessage?.metadata?.botId,
            },
            {
              delay: CONTINUATION_DELAY,
              idempotencyKey: await idempotencyKeys.create(messageId, {
                scope: "global",
              }),
              tags: [`chat:${chatId}`],
            }
          )
          .then(
            () => true,
            (continueError: unknown) => {
              Sentry.captureException(continueError, {
                extra: { chatId, turn },
              })
              return false
            }
          )
      }

      // A routine's run reports how it went once its task is done, so its
      // status is the truth
      // Including the turns an approval wakes, which carry on the run's task
      if (
        row &&
        !continuing &&
        parseRoutineRunIdentity(turnModelUsage.originMessageId)
      )
        await recordRoutineRunOutcome(
          row.userId,
          turnModelUsage.originMessageId,
          routineTurnOutcome({
            failed,
            refused,
            responseMessage,
          })
        ).catch((routineError: unknown) =>
          Sentry.captureException(routineError, { extra: { chatId, turn } })
        )

      // A continuing task reports when it's actually done
      if (row && !continuing)
        await reportUnattendedTurn({
          userId: row.userId,
          chatId,
          runId,
          turn,
          failed,
          refused,
          responseMessage,
        }).catch((reportError: unknown) =>
          Sentry.captureException(reportError, { extra: { chatId, turn } })
        )

      // One line per turn: who spent what, and how it ended
      Sentry.logger[error ? "warn" : "info"]("Chat turn finished", {
        "chat.id": chatId,
        "chat.turn": turn,
        "chat.outcome": refused
          ? "usage_limit"
          : failed
            ? "failed"
            : turnModelUsage.stop
              ? `stopped_${turnModelUsage.stop}`
              : continuing
                ? "continuing"
                : "completed",
        "trigger.task": "chat",
        "trigger.run": runId,
        "usage.ai_provider": turnModelUsage.chatgpt ? "chatgpt" : "krafty",
        ...(row && { "user.id": row.userId }),
        ...(usage && {
          "gen_ai.usage.input_tokens": usage.inputTokens ?? 0,
          "gen_ai.usage.output_tokens": usage.outputTokens ?? 0,
          // Millionths of a dollar, as in the usage ledger
          "usage.cost": turnModelUsage.cost,
          "usage.web_cost": turnModelUsage.webCost,
          "usage.consultation_cost": turnModelUsage.consultationCost,
        }),
        "usage.guard_cost": turnModelUsage.guardCost,
        "usage.follow_up_cost": turnModelUsage.followUpCost,
        "usage.credited": turnModelUsage.credit.credited,
      })

      // The run sleeps between turns, and may be frozen as soon as this returns
      await Sentry.flush(2000)
    },
    run: async ({
      ctx,
      chatId,
      clientData,
      messages,
      tools,
      signal,
      streamText,
    }) => {
      // Read every turn, so edits to the bots apply to the next message
      const {
        chat: row,
        bots,
        bot,
      } = await getChatBots(chatId, clientData?.botId)
      const group = row.kind === "group" ? { chat: row, bots } : undefined
      metadata.set("botId", bot.id)
      // A request that needs an app nobody connected shows its connect cards
      // straight away. Best effort: without it the bot finds them itself.
      const intent =
        "askUser" in tools && "findApps" in tools
          ? appIntent(turnModelUsage.composerText)
          : undefined

      // Tool setup can run at preload. Re-check the current member, funding
      // and preferences on every turn, in parallel with independent reads.
      // No credential refresh, memory search or model work until the gates pass.
      const [
        usage,
        chatgptSelected,
        { memoryOn, timezone: zone },
        anthropic,
        ownerEmails,
        mentioned,
        connectionContext,
      ] = await Promise.all([
        getBotUsage(row.userId, bot.id),
        isChatGPTSelected(row.userId),
        chatPreferences(row.userId, chatId),
        anthropicAllowed(row.userId),
        "executeAppTool" in tools ? ownerEmailAddresses(row.userId) : [],
        resolveMentionedBots(
          turnModelUsage.composerText,
          turnModelUsage.mentions,
          (ids) =>
            db
              .select({
                id: botTable.id,
                name: botTable.name,
                job: botTable.job,
              })
              .from(botTable)
              .where(
                and(eq(botTable.userId, row.userId), inArray(botTable.id, ids))
              )
        ),
        intent
          ? activeAccounts(row.userId).then(
              (accounts) =>
                appIntentInstructions(
                  intent,
                  new Set(accounts.map((account) => account.toolkit))
                ),
              () => undefined
            )
          : undefined,
      ])
      if (usage.tier === "free" && group)
        throw new Error("Group chats require a paid plan.")
      if (!canUseAI(usage.remaining.ai, chatgptSelected))
        throw new Error(USAGE_LIMIT_ERROR)
      turnModelUsage.chatgpt = chatgptSelected
      const composerContext = composerInstructions(
        turnModelUsage.composerText,
        mentioned,
        bot.id,
        turnModelUsage.mentions
      )

      // Set here, not in tools(), which the SDK resolves before onTurnStart
      // has this turn's message
      turnModelUsage.tier = usage.tier
      turnModelUsage.userId = row.userId
      // The limit of the bot the turn started with, even after a handoff
      turnModelUsage.budget = bot.taskBudget
      // The owner's decline wakes the bot: read what they declined from the
      // database, never from the message ID alone. A continuation of that
      // turn still knows what was declined.
      const declinedId = /^approval_(.+)_deny$/.exec(
        rootMessageId(turnModelUsage.messageId)
      )?.[1]
      turnModelUsage.declined = declinedId
        ? await declinedFor(row.userId, declinedId)
        : []
      const decidedId = decisionApprovalId(turnModelUsage.messageId)
      if (decidedId)
        turnModelUsage.originMessageId =
          (await approvalOrigin(row.userId, chatId, decidedId)) ??
          turnModelUsage.originMessageId

      // A later routine can start before the owner answers an earlier one.
      const routine = parseRoutineRunIdentity(turnModelUsage.originMessageId)
      let routineRun
      if (routine) {
        const { userMessageIds, messageId } = turnModelUsage
        const start = userMessageIds.indexOf(routine.runId)
        const intervening = start < 0 ? [] : userMessageIds.slice(start + 1, -1)
        const earlier = intervening.flatMap((id) => {
          const approval = decisionApprovalId(id)
          return approval && approval !== decidedId ? [approval] : []
        })
        const origins = await approvalOrigins(row.userId, chatId, earlier)
        if (decidedId) origins.set(decidedId, routine.runId)
        routineRun = routineRunHistory(messages, {
          userMessageIds,
          currentId: messageId,
          runId: routine.runId,
          approvalOrigins: origins,
        })
        if (!routineRun)
          throw new Error(
            "Couldn’t load this routine’s history. Please try again."
          )
      }
      const routineContext = previousReportInstructions(
        routineRun?.previousReport
      )
      turnModelUsage.anthropic = anthropic
      turnModelUsage.followUps = {
        signal,
        anthropic: turnModelUsage.anthropic,
      }

      // The <memory> block, per answering bot: a handoff brings in that bot's
      // own procedures. Undefined means memory is off for this chat.
      const memoryBlocks = new Map<string, Promise<string>>()
      const memoryFor = (botId: string) => {
        if (!memoryOn) return Promise.resolve(undefined)
        let block = memoryBlocks.get(botId)
        if (!block) {
          block = loadMemoryContext({
            userId: row.userId,
            botId,
            query: turnModelUsage.composerText,
          }).then(
            ({ block, ids }) => {
              chat.defer(touchMemories(ids))
              return block
            },
            (error: unknown) => {
              Sentry.logger.warn("Memory unavailable for this turn", {
                "chat.id": chatId,
                "bot.id": botId,
                "error.type":
                  error instanceof Error ? error.name : "UnknownError",
              })
              return "<memory>Memory could not be loaded for this turn. Call recall if you need it.</memory>"
            }
          )
          memoryBlocks.set(botId, block)
        }
        return block
      }
      const [hydrated, subscriptionModel, memory, fantasy] = await Promise.all([
        hydrateChatAttachments(
          row.userId,
          chatId,
          routineRun?.messages ?? messages,
          { requiredIds: currentChatAttachmentIds() }
        ),
        // Every tool step revalidates this user's credential.
        chatgptSelected ? chatGPTModelForUser(row.userId) : null,
        memoryFor(bot.id),
        readFantasySettings(row.userId, bot.id),
      ])
      const history = routineRun ? hydrated : compactChatHistory(hydrated)
      // Schedules are worked out in the owner's clock, never the UTC date
      const clock = routineClock(zone ?? "UTC", new Date(), {
        assumed: !zone,
      })

      const fantasyContext = fantasySettingsInstructions(fantasy)
      function respond(usage: Usage) {
        // Keep the conversation/session, but release this worker after the turn.
        // The next message boots the current deployment instead of waking an
        // older suspended worker with stale tools or environment variables.
        chat.endRun()

        const appToolsAvailable =
          "searchAppTools" in tools && "executeAppTool" in tools
        const webToolsAvailable = "searchWeb" in tools && "readWebPage" in tools
        const socialToolsAvailable =
          "readReviews" in tools && "readSocialMedia" in tools
        const turnTools = researchToolsForRun(tools, ctx.environment.type)
        const researchSearch = "searchResearchTools" in turnTools
        const computerAvailable = "bash" in tools && usage.remaining.sandbox > 0

        // Stamped on the reply and kept in the transcript with it
        chat.setUIMessageStreamOptions({
          messageMetadata: () => ({ botId: bot.id }),
        })

        // The agent has loaded this turn and passed ownership/allowance checks.
        // Persist the acknowledgement with its response so refreshes retain it.
        if (turnModelUsage.messageId !== botSetupMessageId(bot.id))
          chat.response.write({
            type: "data-messageSeen",
            id: turnModelUsage.messageId,
            data: {
              messageId: turnModelUsage.messageId,
              seenAt: new Date().toISOString(),
            },
          })

        const accounting = createStepAccounting(async (usage, modelId) => {
          turnModelUsage.cost += appModelCost(chatgptSelected, () =>
            chatModelCost(usage, modelId)
          )
          // Tools record their spend while the step runs, so this step's
          // share is everything since the last one ended
          const total = turnSpend()
          turnModelUsage.stepSpends.push(total - turnModelUsage.spentAtStep)
          turnModelUsage.spentAtStep = total
          // Hold what this turn has spent so far, so the account's other
          // turns see it, and stop when the account as a whole runs out
          const cost = turnModelUsage.cost
          if (cost > turnModelUsage.held) {
            await holdUsage(row.userId, turnModelUsage.usageKey, cost)
            turnModelUsage.held = cost
            turnModelUsage.remaining = (await getUsage(row.userId)).remaining.ai
          }
        })
        return streamText({
          onError: reportModelStreamError,
          model:
            subscriptionModel ??
            chatModel(history, { anthropic: turnModelUsage.anthropic }),
          maxRetries: chatgptSelected ? 0 : undefined,
          // The managed streamText takes the prompt as `system` on every AI SDK version
          system: [
            buildChatInstructions(
              bot,
              group,
              appToolsAvailable,
              computerAvailable,
              webToolsAvailable,
              memory,
              {
                paid: usage.tier === "paid",
                clock,
                ownerEmails,
                socialToolsAvailable,
                researchSearch,
              }
            ),
            fantasyContext,
            composerContext,
            connectionContext,
            routineContext,
          ]
            .filter(Boolean)
            .join("\n\n"),
          messages: history,
          tools: turnTools,
          // After a handoff the rest of the turn is the other bot's to answer
          prepareStep: async ({ steps, messages }) => {
            accounting.assertRecorded()
            const handoff = steps
              .flatMap((step) => step.toolResults)
              .findLast((result) => result?.toolName === "handoff")
            const current =
              handoff &&
              bots.find((bot) => bot.id === (handoff.output as Handoff).botId)
            const configured = steps.some((step) =>
              step.toolResults.some(
                (result) => result?.toolName === "configureBot"
              )
            )
            const updated = configured
              ? (await getChatBots(chatId, current?.id ?? clientData?.botId))
                  .bot
              : current

            const [updatedMemory, updatedFantasy] = updated
              ? await Promise.all([
                  memoryFor(updated.id),
                  readFantasySettings(row.userId, updated.id),
                ])
              : []

            return {
              model:
                subscriptionModel ??
                chatModel(messages, { anthropic: turnModelUsage.anthropic }),
              ...(updated && {
                instructions: [
                  buildChatInstructions(
                    updated,
                    group,
                    appToolsAvailable,
                    computerAvailable,
                    webToolsAvailable,
                    updatedMemory,
                    {
                      paid: usage.tier === "paid",
                      clock,
                      ownerEmails,
                      socialToolsAvailable,
                      researchSearch,
                    }
                  ),
                  fantasySettingsInstructions(updatedFantasy ?? null),
                  composerContext,
                  connectionContext,
                  routineContext,
                ]
                  .filter(Boolean)
                  .join("\n\n"),
              }),
            }
          },
          onStepEnd: async (step) => {
            observeModelStep("chat", step)
            const { usage, model, finishReason } = step
            turnModelUsage.lastFinishReason = finishReason
            turnModelUsage.waitingForPerson = stepWaitsForPerson(
              step.toolResults
            )
            await accounting.record(usage, model.modelId)
            if (accounting.failed) {
              // Do not continue a task past a failed hold, even at a step cap.
              turnModelUsage.spendCapReached = true
              Sentry.captureMessage("Chat step accounting failed", "error")
            }
          },
          stopWhen: [
            () => turnModelUsage.waitingForPerson,
            // A computer step waits for the owner now; app actions from one
            // reply are prepared together and decided together, so the
            // reply ends on its own after them (or when the batch is full)
            () => turnModelUsage.stopForApproval,
            ({ steps }) =>
              steps.some((step) =>
                step.toolResults.some((result) =>
                  [
                    "createTeammate",
                    "createGroupChat",
                    "delegateToTeammate",
                  ].includes(result?.toolName ?? "")
                )
              ),
            // Desktop work is one small action per step. A task still going
            // at either cap carries on in a continuation turn (onTurnComplete).
            ({ steps }) => {
              const reached =
                steps.length >= TURN_STEP_LIMIT ||
                Date.now() - turnModelUsage.startedAt >= TURN_TIME_LIMIT_MS
              if (reached) turnModelUsage.capReached = true
              return reached
            },
            // A long turn ends once it has spent what was left, counting the
            // account's other running turns
            () => {
              const spent =
                !chatgptSelected &&
                (turnModelUsage.remaining <= 0 ||
                  turnModelUsage.cost +
                    turnModelUsage.webCost +
                    turnModelUsage.consultationCost >=
                    usage.remaining.ai)
              if (spent) turnModelUsage.spendCapReached = true
              return spent
            },
            // The person's limit for one task, counting the turns it
            // continues. Checked after each step, so the step that crosses
            // it finishes.
            () => {
              const reached = taskBudgetReached(
                turnModelUsage.budget,
                turnModelUsage.priorSpend + turnSpend()
              )
              if (reached) turnModelUsage.stop = "budget"
              return reached
            },
            // The same step with the same result, over and over
            ({ steps }) => {
              const repeated = repeatedSteps(steps)
              if (repeated < LOOP_STEP_LIMIT) return false
              turnModelUsage.stop = "loop"
              turnModelUsage.repeated = repeated
              return true
            },
          ],
          abortSignal: signal,
        })
      }
      // Parallel turns on one account see each other through usage holds
      // (onStepEnd), so no account-wide lock is held while the model streams.
      return respond(usage)
    },
  })

// A key card the reply ended on, still waiting for the person (lib/secret-tools.ts)
function pendingSecretRequest(message?: ChatUIMessage) {
  const part = message?.parts.findLast(
    (part) =>
      part.type === "tool-requestSecret" && part.state === "output-available"
  )
  return part?.type === "tool-requestSecret" &&
    part.state === "output-available" &&
    part.output.state === "requested"
    ? part.output
    : undefined
}

// How a routine's run ended: stopped for the owner, failed, or done
function routineTurnOutcome({
  failed,
  refused,
  responseMessage,
}: {
  failed: boolean
  refused: boolean
  responseMessage?: ChatUIMessage
}) {
  const question = responseMessage?.parts.findLast(
    (part) => part.type === "tool-askUser" && part.state === "output-available"
  )
  if (turnModelUsage.approvalRequested)
    return { status: "blocked" as const, detail: "Waiting for your approval" }
  const secret = pendingSecretRequest(responseMessage)
  if (secret)
    return {
      status: "blocked" as const,
      detail: `Waiting for you to save ${secret.label}`.slice(0, 300),
    }
  if (
    question?.type === "tool-askUser" &&
    question.state === "output-available"
  )
    return {
      status: "blocked" as const,
      detail: question.output.question.slice(0, 300),
    }
  if (refused)
    return {
      status: "failed" as const,
      detail: "Your AI allowance ran out before the run finished.",
    }
  if (failed)
    return {
      status: "failed" as const,
      detail: "Something went wrong during the run. Open the chat to retry.",
    }
  if (turnModelUsage.stop === "budget" && turnModelUsage.budget)
    return {
      status: "blocked" as const,
      detail: `Stopped at the bot's ${formatBudget(turnModelUsage.budget)} limit per task.`,
    }
  if (turnModelUsage.stop === "loop")
    return {
      status: "failed" as const,
      detail: "It kept repeating the same step, so Krafty stopped it.",
    }
  if (turnModelUsage.computerBusy)
    return {
      status: "failed" as const,
      detail: `${turnModelUsage.computerBusy} was using the computer.`,
    }
  return { status: "completed" as const }
}

// A person who wasn't watching hears about the turn: work a routine, a
// delegation, an approval or a task started, and any turn long enough that
// they've probably walked away. An approval request was already announced.
const LONG_TURN_MS = 2 * 60_000
async function reportUnattendedTurn(turn: {
  userId: string
  chatId: string
  runId: string
  turn: number
  failed: boolean
  refused: boolean
  responseMessage?: ChatUIMessage
}) {
  if (turnModelUsage.approvalRequested) return
  const origin = unattendedOrigin(turnModelUsage.messageId)
  // A task that ran through continuation turns was long, however short its
  // last turn was
  const long =
    Date.now() - turnModelUsage.startedAt >= LONG_TURN_MS ||
    continuationDepth(turnModelUsage.messageId) > 0
  if (!origin && !long) return

  const botId = turn.responseMessage?.metadata?.botId
  const [bot] = botId
    ? await db
        .select({ id: botTable.id, name: botTable.name })
        .from(botTable)
        .where(and(eq(botTable.id, botId), eq(botTable.userId, turn.userId)))
    : []
  const name = bot?.name ?? "Your bot"
  const parts = turn.responseMessage?.parts ?? []
  const question = parts.findLast(
    (part) => part.type === "tool-askUser" && part.state === "output-available"
  )
  const text = chatPreview(
    parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join(" ")
  ).slice(0, 200)
  const path = `/chats/${turn.chatId}`
  const dedupeKey = `turn:${turn.runId}:${turn.turn}`

  if (
    question?.type === "tool-askUser" &&
    question.state === "output-available"
  ) {
    await recordActivity(
      {
        userId: turn.userId,
        kind: "question_asked",
        title: `${name} has a question`,
        detail: question.output.question,
        botId: bot?.id,
        chatId: turn.chatId,
        dedupeKey,
      },
      { title: `${name} has a question`, body: question.output.question, path }
    )
    return
  }
  // A key card waits for the person the same way a question does
  const secret = pendingSecretRequest(turn.responseMessage)
  if (secret) {
    const title = `${name} needs ${secret.label}`
    const body = `Open the chat to save it. ${secret.description}`
    await recordActivity(
      {
        userId: turn.userId,
        kind: "question_asked",
        title,
        detail: body,
        botId: bot?.id,
        chatId: turn.chatId,
        dedupeKey,
      },
      { title, body, path }
    )
    return
  }
  // Another bot had the computer: the work didn't fail, it waits for a rerun
  if (origin && turnModelUsage.computerBusy) {
    const title = `${name} couldn't use the computer`
    const body = `${turnModelUsage.computerBusy} was using it. Run it again later.`
    await recordActivity(
      {
        userId: turn.userId,
        kind: "work_failed",
        title,
        detail: body,
        botId: bot?.id,
        chatId: turn.chatId,
        dedupeKey,
      },
      { title, body, path }
    )
    return
  }
  // Stopped on purpose: at the bot's limit per task, or in a loop
  if (!turn.failed && turnModelUsage.stop) {
    const title =
      turnModelUsage.stop === "budget"
        ? `${name} stopped at its spend limit`
        : `${name} stopped repeating itself`
    const body =
      turnModelUsage.stop === "budget" && turnModelUsage.budget
        ? `It used its ${formatBudget(turnModelUsage.budget)} limit for this task. Open the chat to keep going.`
        : turnModelUsage.credit.credited > 0
          ? `It kept taking the same step, so Krafty stopped it and gave back ${formatSpend(turnModelUsage.credit.credited)}.`
          : "It kept taking the same step, so Krafty stopped it."
    await recordActivity(
      {
        userId: turn.userId,
        kind: "work_failed",
        title,
        detail: body,
        botId: bot?.id,
        chatId: turn.chatId,
        dedupeKey,
      },
      { title, body, path }
    )
    return
  }
  const failed = turn.failed || turn.refused
  const title = failed
    ? `${name} couldn't finish`
    : `${name} finished${origin === "routine" ? " a routine" : ""}`
  const body = turn.refused
    ? "Your AI allowance ran out before the work was done."
    : failed
      ? "Something went wrong. Open the chat to retry."
      : text || "Open the chat to see the result."
  await recordActivity(
    {
      userId: turn.userId,
      kind: failed ? "work_failed" : "work_finished",
      title,
      detail: body,
      botId: bot?.id,
      chatId: turn.chatId,
      dedupeKey,
    },
    { title, body, path }
  )
}
