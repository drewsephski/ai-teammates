import {
  parseRoutineRunIdentity,
  type RoutineRunOutcome,
} from "./routine-policy"
import { formatBudget, formatSpend, type TurnUsage } from "./turn-spend"

export type ContinuationState =
  "none" | "queued" | "rejected" | "limit" | "unavailable" | "exhausted"

export async function enqueueContinuation(
  enqueue: () => Promise<unknown>,
  report: (error: unknown) => void
): Promise<ContinuationState> {
  try {
    await enqueue()
    return "queued"
  } catch (error) {
    report(error)
    return "rejected"
  }
}

// The caller resolves approval origins before projecting the turn event.
export function turnActivityIdentity(
  originMessageId: string | undefined,
  runId: string,
  turn: number
) {
  return {
    routineRunId: parseRoutineRunIdentity(originMessageId)?.runId,
    dedupeKey: `turn:${runId}:${turn}`,
  }
}

export type TurnReport = {
  outcome: RoutineRunOutcome
  notice?: {
    kind: "work_finished" | "work_failed" | "question_asked"
    title: string
    body?: string
  }
}

type TurnFacts = {
  continuation: ContinuationState
  failed: boolean
  refused: boolean
  stopped: boolean
  lastFinishReason?: string
  approvalRequested: boolean
  waitingForPerson: boolean
  secret?: { label: string; description: string }
  question?: string
  teamAction: boolean
  stop?: TurnUsage["stop"]
  budget: number | null
  credited: number
  computerBusy?: string
  accountingFailed: boolean
  spendCapReached: boolean
}

function interrupted(
  detail: string,
  title = "couldn't finish",
  body = detail
): TurnReport {
  return {
    outcome: { status: "failed", detail },
    notice: { kind: "work_failed", title, body },
  }
}

// Reporting has a different meaning from credit eligibility. In particular,
// Stop can interrupt work even though the completed steps are still billable.
export function turnReport(t: TurnFacts): TurnReport | undefined {
  if (t.continuation === "queued") return
  if (t.approvalRequested)
    return {
      outcome: { status: "blocked", detail: "Waiting for your approval" },
    }
  if (t.secret)
    return {
      outcome: {
        status: "blocked",
        detail: `Waiting for you to save ${t.secret.label}`.slice(0, 300),
      },
      notice: {
        kind: "question_asked",
        title: `needs ${t.secret.label}`,
        body: `Open the chat to save it. ${t.secret.description}`,
      },
    }
  if (t.question !== undefined)
    return {
      outcome: { status: "blocked", detail: t.question.slice(0, 300) },
      notice: {
        kind: "question_asked",
        title: "has a question",
        body: t.question,
      },
    }
  if (t.stopped) return interrupted("You stopped this task.", "stopped")
  if (t.refused)
    return interrupted("Your AI allowance ran out before the run finished.")
  if (t.failed)
    return interrupted(
      "Something went wrong during the run. Open the chat to retry."
    )
  if (t.stop === "budget" && t.budget) {
    const limit = formatBudget(t.budget)
    return {
      outcome: {
        status: "blocked",
        detail: `Stopped at the bot's ${limit} limit per task.`,
      },
      notice: {
        kind: "work_failed",
        title: "stopped at its spend limit",
        body: `It used its ${limit} limit for this task. Open the chat to keep going.`,
      },
    }
  }
  if (t.stop === "loop")
    return interrupted(
      "It kept repeating the same step, so Krafty stopped it.",
      "stopped repeating itself",
      t.credited > 0
        ? `It kept taking the same step, so Krafty stopped it and gave back ${formatSpend(t.credited)}.`
        : undefined
    )
  if (t.computerBusy)
    return interrupted(
      `${t.computerBusy} was using the computer.`,
      "couldn't use the computer",
      `${t.computerBusy} was using it. Run it again later.`
    )
  if (t.waitingForPerson)
    return {
      outcome: { status: "blocked", detail: "Waiting for you in the chat." },
      notice: {
        kind: "question_asked",
        title: "needs your help",
        body: "Open the chat to continue.",
      },
    }
  if (t.continuation === "rejected")
    return interrupted(
      "Krafty couldn't queue the next step. Open the chat to retry."
    )
  if (t.lastFinishReason === "tool-calls" && !t.teamAction) {
    if (t.accountingFailed)
      return interrupted("Krafty couldn't confirm usage for the next step.")
    if (t.spendCapReached || t.continuation === "exhausted")
      return interrupted("There wasn't enough allowance to continue.")
    if (t.continuation === "unavailable")
      return interrupted("Krafty couldn't check the remaining allowance.")
    if (t.continuation === "limit")
      return interrupted("The task reached its continuation limit.")
  }
  return {
    outcome: { status: "completed" },
    notice: { kind: "work_finished", title: "finished" },
  }
}
