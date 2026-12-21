import * as Sentry from "@sentry/node"
import { runs } from "@trigger.dev/sdk"
import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  ne,
  notInArray,
  or,
  sql,
} from "drizzle-orm"

import { db } from "@/db"
import {
  activityEvents,
  approvals,
  bots,
  chatMembers,
  chats,
  routineEvents,
  routineInsertSchema,
  routineRuns,
  routineUpdateSchema,
  routines,
  userSettings,
  type Routine,
  type RoutineInsert,
  type RoutineUpdate,
} from "@/db/schema"
import { canUseAI } from "@/lib/chatgpt-policy"
import { isChatGPTSelected } from "@/lib/chatgpt-connection"
import { postChatMessage } from "@/lib/chat-dispatch"
import { recordActivity } from "@/lib/notify"
import { giftLessonMessage } from "@/lib/gift-lessons"
import {
  assertRoutineCapacity,
  describeSchedule,
  giftScheduleSchema,
  MISSED_RUN_ERROR,
  nextRunAt,
  normalizeSchedule,
  parseRoutineRunMessageId,
  parseRoutineRunIdentity,
  planDueRun,
  reportedRoutineStatus,
  ROUTINE_RUN_START_GRACE_MS,
  routineOutcomeError,
  routineRunMessageId,
  routineRunPrompt,
  STOPPED_RUN_ERROR,
  stoppedRunIsRecent,
  weeklyQuestion,
  stuckRoutineRunVerdict,
  type RoutineRunOutcome,
} from "@/lib/routine-policy"
import { teamOperationId } from "@/lib/team-policy"
import { assertBotAccess } from "@/lib/teammates"
import { getAccountPlan, getUsage } from "@/lib/usage"
import { routineTriggers, type RoutineTriggers } from "@/lib/composio"
import {
  EVENT_ACCOUNT_CHOICE_ERROR,
  EVENT_CONNECT_ERROR,
  EVENT_ROUTINE_CHANGE_ERROR,
  EVENT_RUNS_PER_DAY,
  ROUTINE_EVENTS,
  triggerConfig,
} from "@/lib/routine-events"

// Never the owner or the provider's trigger and account IDs
type Internal = "userId" | "triggerId" | "triggerAccountId" | "lastRunId"
export type PublicRoutine = Omit<Routine, Internal> & { description: string }

export function publicRoutine(row: Routine): PublicRoutine {
  const routine: Partial<Routine> = { ...row }
  if (row.schedule.kind === "daily") {
    const { kind, time, days } = row.schedule
    routine.schedule = { kind, time, days }
  }
  delete routine.userId
  delete routine.triggerId
  delete routine.lastRunId
  delete routine.triggerAccountId
  return {
    ...(routine as Omit<Routine, Internal>),
    description: describeSchedule(row.schedule, row.timezone),
  }
}

export async function listRoutines(userId: string, botId?: string) {
  const rows = await db
    .select()
    .from(routines)
    .where(
      and(
        eq(routines.userId, userId),
        botId ? eq(routines.botId, botId) : undefined
      )
    )
    .orderBy(desc(routines.createdAt))
  return rows.map(publicRoutine)
}

// `botId` narrows it further: a bot may only change its own routines
async function ownedRoutine(userId: string, routineId: string, botId?: string) {
  const [row] = await db
    .select()
    .from(routines)
    .where(
      and(
        eq(routines.id, routineId),
        eq(routines.userId, userId),
        botId ? eq(routines.botId, botId) : undefined
      )
    )
  if (!row) throw new Error("Routine not found")
  return row
}

// The timezone the owner saved, or null when they never did
export async function savedTimeZone(userId: string) {
  const [row] = await db
    .select({ timezone: userSettings.timezone })
    .from(userSettings)
    .where(eq(userSettings.userId, userId))
  return row?.timezone || null
}

export async function userTimeZone(userId: string) {
  return (await savedTimeZone(userId)) ?? "UTC"
}

// The chat a routine reports to: the one asked for, if the bot is in it, or
// the bot's latest direct chat, or a new one.
async function routineChat(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  userId: string,
  botId: string,
  operationId: string,
  chatId?: string
) {
  if (chatId) {
    const member = await routineMember(tx, userId, chatId, botId)
    if (!member) throw new Error("Chat not found")
    return chatId
  }
  const [latest] = await tx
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
    .orderBy(desc(chats.lastMessageAt))
    .limit(1)
  if (latest) return latest.id
  const id = `chat_${operationId}`
  await tx
    .insert(chats)
    .values({ id, userId, kind: "direct" })
    .onConflictDoNothing()
  await tx
    .insert(chatMembers)
    .values({ chatId: id, botId })
    .onConflictDoNothing()
  return id
}

async function routineMember(
  reader: Pick<typeof db, "select">,
  userId: string,
  chatId: string,
  botId: string
) {
  const [member] = await reader
    .select({ chatId: chatMembers.chatId })
    .from(chatMembers)
    .innerJoin(chats, eq(chats.id, chatMembers.chatId))
    .innerJoin(bots, eq(bots.id, chatMembers.botId))
    .where(
      and(
        eq(chatMembers.chatId, chatId),
        eq(chatMembers.botId, botId),
        eq(chats.userId, userId),
        eq(bots.userId, userId)
      )
    )
  return member
}

// Idempotent on requestId, so a retried form or tool call returns the same row
export async function createRoutine(
  userId: string,
  input: RoutineInsert,
  options: { chatId?: string; triggers?: RoutineTriggers } = {}
) {
  const values = routineInsertSchema.parse(input)
  const id = teamOperationId(userId, "routine", values.requestId)
  const findRoutine = (reader: Pick<typeof db, "select">) =>
    reader
      .select()
      .from(routines)
      .where(and(eq(routines.id, id), eq(routines.userId, userId)))
  async function requireBot(reader: Pick<typeof db, "select">) {
    const [bot] = await reader
      .select({ id: bots.id })
      .from(bots)
      .where(and(eq(bots.id, values.botId), eq(bots.userId, userId)))
    if (!bot) throw new Error("Bot not found")
  }

  const [existing] = await findRoutine(db)
  if (existing) return publicRoutine(existing)
  await requireBot(db)
  await assertBotAccess(userId, values.botId)
  const plan = await getAccountPlan(userId)

  const { row, created } = await db.transaction(async (tx) => {
    // Share the gift claim lock. Read again after waiting so retries at
    // capacity return the winning row without consuming another slot.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`team:${userId}`}, 0))`
    )
    const [retry] = await findRoutine(tx)
    if (retry) return { row: retry, created: false }
    await requireBot(tx)
    const [{ total }] = await tx
      .select({ total: count() })
      .from(routines)
      .where(eq(routines.userId, userId))
    assertRoutineCapacity(plan.tier, total)

    // A one-off given as a wall-clock time is stored as the instant it means
    const schedule = normalizeSchedule(values.schedule, values.timezone)
    const next = nextRunAt(schedule, values.timezone, new Date())
    if (!next && schedule.kind !== "event")
      throw new Error("Pick a time in the future.")
    const chatId = await routineChat(
      tx,
      userId,
      values.botId,
      id,
      options.chatId
    )
    const [inserted] = await tx
      .insert(routines)
      .values({
        id,
        userId,
        botId: values.botId,
        chatId,
        title: values.title,
        prompt: values.prompt,
        schedule,
        timezone: values.timezone,
        nextRunAt: next,
      })
      .onConflictDoNothing()
      .returning()
    if (inserted) return { row: inserted, created: true }
    const [winner] = await findRoutine(tx)
    if (!winner) throw new Error("Routine not found")
    return { row: winner, created: false }
  })
  if (created && row.schedule.kind === "event")
    return publicRoutine(await watchEvent(row, row.schedule, options))
  return publicRoutine(row)
}

// Starts the Composio trigger for a new event routine. Without it the
// routine would never run, so it goes again if the trigger can't be made.
async function watchEvent(
  row: Routine,
  event: Extract<Routine["schedule"], { kind: "event" }>,
  options: { triggers?: RoutineTriggers }
) {
  const kind = ROUTINE_EVENTS[event.trigger]
  try {
    const watched = await (options.triggers ?? routineTriggers).create(
      row.userId,
      {
        slug: event.trigger,
        toolkit: kind.toolkit,
        config: triggerConfig(event),
      },
      event.accountId
    )
    const [saved] = await db
      .update(routines)
      .set({
        triggerId: watched.triggerId,
        triggerAccountId: watched.accountId,
      })
      .where(eq(routines.id, row.id))
      .returning()
    return saved
  } catch (error) {
    await db.delete(routines).where(eq(routines.id, row.id))
    const message = error instanceof Error ? error.message : ""
    if (
      EVENT_CONNECT_ERROR.test(message) ||
      EVENT_ACCOUNT_CHOICE_ERROR.test(message)
    )
      throw error
    Sentry.captureException(error, { extra: { routineId: row.id } })
    throw new Error(`Couldn't start watching ${kind.toolkit}. Try again.`)
  }
}

export async function updateRoutine(
  userId: string,
  routineId: string,
  input: RoutineUpdate,
  options: { botId?: string; triggers?: RoutineTriggers } = {}
) {
  const patch = routineUpdateSchema.parse(input)
  const current = await ownedRoutine(userId, routineId, options.botId)
  if (current.schedule.kind === "event" || patch.schedule?.kind === "event")
    return updateEventRoutine(current, patch, options)
  const timezone = patch.timezone ?? current.timezone
  // Preserve gift content on time edits from clients that only know daily schedules.
  const schedule =
    patch.schedule &&
    ("series" in current.schedule || "lesson" in current.schedule)
      ? giftScheduleSchema.parse({
          ...patch.schedule,
          series: current.schedule.series,
          lesson: current.schedule.lesson,
        })
      : (patch.schedule ?? current.schedule)
  const merged = {
    ...current,
    ...patch,
    timezone,
    schedule: normalizeSchedule(schedule, timezone),
  }
  // Rescheduling or resuming starts the clock from now
  const reschedule =
    patch.schedule !== undefined ||
    patch.timezone !== undefined ||
    (patch.enabled === true && !current.enabled)
  const next = merged.enabled
    ? reschedule || !current.nextRunAt
      ? nextRunAt(merged.schedule, merged.timezone, new Date())
      : current.nextRunAt
    : null
  if (merged.enabled && !next) throw new Error("Pick a time in the future.")
  const [row] = await db
    .update(routines)
    .set({
      ...patch,
      ...(patch.schedule && { schedule: merged.schedule }),
      nextRunAt: next,
    })
    .where(and(eq(routines.id, routineId), eq(routines.userId, userId)))
    .returning()
  if (!row) throw new Error("Routine not found")
  return publicRoutine(row)
}

// An event routine can be renamed, reworded, paused and resumed. What starts
// it is fixed: a new trigger is a new routine.
async function updateEventRoutine(
  current: Routine,
  patch: RoutineUpdate,
  options: { triggers?: RoutineTriggers }
) {
  const changesTrigger =
    patch.schedule !== undefined &&
    JSON.stringify(patch.schedule) !== JSON.stringify(current.schedule)
  if (changesTrigger) throw new Error(EVENT_ROUTINE_CHANGE_ERROR)
  if (
    patch.enabled !== undefined &&
    patch.enabled !== current.enabled &&
    current.triggerId
  ) {
    try {
      await (options.triggers ?? routineTriggers).setEnabled(
        current.triggerId,
        patch.enabled
      )
    } catch (error) {
      Sentry.captureException(error, { extra: { routineId: current.id } })
      throw new Error(
        patch.enabled
          ? "Couldn't resume the routine. Try again."
          : "Couldn't pause the routine. Try again."
      )
    }
  }
  // An unchanged schedule may come along with the edit; it's never written
  const rest = { ...patch }
  delete rest.schedule
  const [row] = await db
    .update(routines)
    .set({ ...rest, nextRunAt: null })
    .where(
      and(eq(routines.id, current.id), eq(routines.userId, current.userId))
    )
    .returning()
  if (!row) throw new Error("Routine not found")
  return publicRoutine(row)
}

export async function deleteRoutine(
  userId: string,
  routineId: string,
  options: { botId?: string; triggers?: RoutineTriggers } = {}
) {
  const [row] = await db
    .delete(routines)
    .where(
      and(
        eq(routines.id, routineId),
        eq(routines.userId, userId),
        options.botId ? eq(routines.botId, options.botId) : undefined
      )
    )
    .returning({ id: routines.id, triggerId: routines.triggerId })
  if (!row) throw new Error("Routine not found")
  // Best effort: an event for a deleted routine is ignored, and its trigger
  // removed then (dispatchRoutineEvent)
  if (row.triggerId)
    await (options.triggers ?? routineTriggers)
      .remove(row.triggerId)
      .catch((error: unknown) =>
        Sentry.captureException(error, { extra: { routineId } })
      )
}

// What a run needs from outside the database. Injected so tests can prove a
// claimed routine is dispatched without Trigger.dev, Clerk or a model.
export type RoutineRunDeps = {
  post: typeof postChatMessage
  // A reason to skip this run (worded for the owner), or undefined to go on
  check: (routine: Routine) => Promise<string | undefined>
}

async function checkRoutineRun(routine: Routine) {
  try {
    await assertBotAccess(routine.userId, routine.botId)
  } catch {
    // Plan-neutral: this reaches the phone, where upgrade copy isn't allowed
    return "This bot isn't available on your current plan."
  }
  const usage = await getUsage(routine.userId)
  if (!canUseAI(usage.remaining.ai, await isChatGPTSelected(routine.userId)))
    return "Your AI allowance is used up until it resets."
  return undefined
}

const liveRunDeps: RoutineRunDeps = {
  post: postChatMessage,
  check: checkRoutineRun,
}

type RunStatus = (typeof routineRuns.$inferSelect)["status"]

// Writes one run's row. `onlyFrom` makes the write conditional on the row's
// current status, the way the routine's own lastStatus writes are, so a
// retry never overwrites an outcome that's already in.
async function saveRun(
  run: {
    routine: Pick<Routine, "id" | "userId">
    scheduledAt: Date
    runId?: string
  },
  status: RunStatus,
  detail: string | null,
  onlyFrom?: RunStatus[]
) {
  const id = run.runId ?? routineRunMessageId(run.routine.id, run.scheduledAt)
  await db
    .insert(routineRuns)
    .values({
      id,
      routineId: run.routine.id,
      userId: run.routine.userId,
      scheduledAt: run.scheduledAt,
      status,
      detail,
    })
    .onConflictDoUpdate({
      target: routineRuns.id,
      set: { status, detail, updatedAt: new Date() },
      ...(onlyFrom && { setWhere: inArray(routineRuns.status, onlyFrom) }),
    })
}

// Adds what a turn of a run spent, once per turn key: a run's continuation
// and approval turns add theirs to the same run
export async function addRoutineRunSpend(
  userId: string,
  messageId: string | undefined,
  turnKey: string,
  amount: number
) {
  const run = parseRoutineRunIdentity(messageId)
  if (!run || amount <= 0) return
  await db
    .update(routineRuns)
    .set({
      spent: sql`${routineRuns.spent} + ${Math.round(amount)}`,
      spentKeys: sql`array_append(${routineRuns.spentKeys}, ${turnKey})`,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(routineRuns.id, run.runId),
        eq(routineRuns.userId, userId),
        sql`not (${turnKey} = any(${routineRuns.spentKeys}))`
      )
    )
}

export type PublicRoutineRun = {
  id: string
  scheduledAt: Date
  status: RunStatus
  detail: string | null
  spent: number
}

// The latest runs of the person's routines, `perRoutine` each, newest first
export async function recentRoutineRuns(
  userId: string,
  options: { routineId?: string; perRoutine?: number } = {}
) {
  const perRoutine = options.perRoutine ?? 5
  // Bound each indexed scan before joining. A busy routine cannot crowd
  // quieter routines out of the owner's Activity list.
  const recent = db
    .select({
      id: routineRuns.id,
      routineId: routineRuns.routineId,
      scheduledAt: routineRuns.scheduledAt,
      status: routineRuns.status,
      detail: routineRuns.detail,
      spent: routineRuns.spent,
    })
    .from(routineRuns)
    .where(
      and(
        eq(routineRuns.userId, userId),
        eq(routineRuns.routineId, routines.id)
      )
    )
    .orderBy(desc(routineRuns.scheduledAt), desc(routineRuns.id))
    .limit(perRoutine)
    .as("recent")
  const rows = await db
    .select({
      id: recent.id,
      routineId: recent.routineId,
      scheduledAt: recent.scheduledAt,
      status: recent.status,
      detail: recent.detail,
      spent: recent.spent,
    })
    .from(routines)
    .innerJoinLateral(recent, sql`true`)
    .where(
      and(
        eq(routines.userId, userId),
        options.routineId ? eq(routines.id, options.routineId) : undefined
      )
    )
    .orderBy(desc(recent.scheduledAt), desc(recent.id))
  const byRoutine = new Map<string, PublicRoutineRun[]>()
  for (const { routineId, ...run } of rows) {
    const list = byRoutine.get(routineId) ?? []
    list.push(run)
    byRoutine.set(routineId, list)
  }
  return byRoutine
}

// One routine's runs, for its owner only
export async function listRoutineRuns(
  userId: string,
  routineId: string,
  limit = 20
) {
  await ownedRoutine(userId, routineId)
  return (
    (
      await recentRoutineRuns(userId, {
        routineId,
        perRoutine: Math.min(Math.max(limit, 1), 50),
      })
    ).get(routineId) ?? []
  )
}

function latestRunIdentity(runId: string, scheduledAt: Date) {
  return or(
    eq(routines.lastRunId, runId),
    parseRoutineRunMessageId(runId)
      ? and(isNull(routines.lastRunId), eq(routines.lastRunAt, scheduledAt))
      : undefined
  )
}

// Posts one run into the routine's chat, after the checks a person's own
// message would pass. Returns what happened, and never throws for the owner's
// plan or allowance: those are recorded as a skipped run. lastRunAt is the
// time the run was due, which is how its outcome finds it again
// (recordRoutineRunOutcome).
export async function runRoutine(
  routine: Routine,
  scheduledAt: Date,
  deps: RoutineRunDeps = liveRunDeps,
  // What the app sent, when an event started the run
  event?: { trigger: string; payload: unknown },
  reservedRunId?: string
) {
  const messageId =
    reservedRunId ?? routineRunMessageId(routine.id, scheduledAt)
  const skip = async (reason: string) => {
    await db
      .update(routines)
      .set({
        lastStatus: "skipped",
        lastError: reason,
        lastRunAt: scheduledAt,
        lastRunId: messageId,
      })
      .where(
        and(
          eq(routines.id, routine.id),
          reservedRunId
            ? and(
                eq(routines.lastRunId, messageId),
                eq(routines.lastStatus, "started")
              )
            : undefined
        )
      )
    await saveRun(
      { routine, scheduledAt, runId: messageId },
      "skipped",
      reason,
      reservedRunId ? ["started"] : undefined
    )
    await recordActivity(
      {
        userId: routine.userId,
        kind: "routine_skipped",
        title: `${routine.title} didn't run`,
        detail: reason,
        botId: routine.botId,
        chatId: routine.chatId,
        dedupeKey: `${messageId}:skipped`,
      },
      {
        title: `${routine.title} didn't run`,
        body: reason,
        path: "/activity",
      }
    )
    return "skipped" as const
  }

  const question = weeklyQuestion(
    routine.schedule,
    routine.timezone,
    scheduledAt
  )
  if (question === null)
    return skip("This week is outside the scheduled series.")
  if (!(await routineMember(db, routine.userId, routine.chatId, routine.botId)))
    return skip("The assigned bot is no longer in this chat.")
  const reason = await deps.check(routine)
  if (reason) return skip(reason)

  // Mark the run started before it is posted: the turn can finish, and report
  // its outcome, before the append request returns. A retry of a run that has
  // already reported (completed or blocked) leaves that outcome alone.
  if (!reservedRunId)
    await db
      .update(routines)
      .set({
        lastStatus: "started",
        lastError: null,
        lastRunAt: scheduledAt,
        lastRunId: messageId,
      })
      .where(
        and(
          eq(routines.id, routine.id),
          or(
            isNull(routines.lastRunAt),
            ne(routines.lastRunAt, scheduledAt),
            isNull(routines.lastStatus),
            notInArray(routines.lastStatus, ["completed", "blocked"])
          )
        )
      )
  if (!reservedRunId)
    await saveRun({ routine, scheduledAt, runId: messageId }, "started", null, [
      "started",
      "failed",
      "skipped",
    ])

  try {
    // The scheduled message displays the lesson before the model starts.
    // A tool-only reply cannot skip the tip, even on older mobile clients.
    const message =
      "lesson" in routine.schedule && routine.schedule.lesson
        ? giftLessonMessage(routine.schedule.lesson, routine, scheduledAt)
        : {
            text: routineRunPrompt(
              question
                ? {
                    title: routine.title,
                    prompt: `${routine.prompt}\n\nThis week's question, already shown in the chat:\n${question}`,
                  }
                : routine,
              event
            ),
            displayPrompt: question
              ? `${routine.title}\n\n${question}`
              : `Routine: ${routine.title}`,
          }
    await deps.post(
      routine.chatId,
      { id: messageId, ...message },
      { botId: routine.botId }
    )
  } catch (error) {
    Sentry.captureException(error, { extra: { routineId: routine.id } })
    await db
      .update(routines)
      .set({ lastStatus: "failed", lastError: "Couldn't start the run." })
      .where(
        and(
          eq(routines.id, routine.id),
          latestRunIdentity(messageId, scheduledAt),
          eq(routines.lastStatus, "started")
        )
      )
    await saveRun(
      { routine, scheduledAt, runId: messageId },
      "failed",
      "Couldn't start the run.",
      ["started"]
    )
    await recordActivity({
      userId: routine.userId,
      kind: "routine_failed",
      title: `${routine.title} couldn't start`,
      botId: routine.botId,
      chatId: routine.chatId,
      dedupeKey: `${messageId}:failed`,
    })
    return "failed" as const
  }
  await recordActivity({
    userId: routine.userId,
    kind: "routine_started",
    title: `${routine.title} started`,
    botId: routine.botId,
    chatId: routine.chatId,
    dedupeKey: messageId,
  })
  return "started" as const
}

async function pendingRunApproval(
  reader: Pick<typeof db, "select">,
  userId: string,
  runId: string
) {
  const [waiting] = await reader
    .select({ id: approvals.id })
    .from(approvals)
    .where(
      and(
        eq(approvals.userId, userId),
        eq(approvals.originMessageId, runId),
        eq(approvals.state, "pending"),
        gt(approvals.expiresAt, new Date())
      )
    )
    .limit(1)

  return !!waiting
}

// How a routine's run ended, reported by the turn that did the work (its
// message ID is `routine_<id>_<scheduledAt>`). Only that owner's routine, and
// only while that run is still the latest: a late report from an earlier run
// never overwrites a newer one. Safe to call twice.
export async function recordRoutineRunOutcome(
  userId: string,
  messageId: string | undefined,
  outcome: RoutineRunOutcome
) {
  const run = parseRoutineRunIdentity(messageId)
  if (!run) return { updated: false as const }
  const [stored] = await db
    .select()
    .from(routineRuns)
    .where(and(eq(routineRuns.id, run.runId), eq(routineRuns.userId, userId)))
  // Timed messages carry their scheduled time even without a run row.
  // An event has no encoded time and must resolve its owner-scoped row.
  if (!stored && !run.scheduledAt) return { updated: false as const }
  // A partial approval decision now gets its own confirmation turn. It must
  // not mark the original scheduled task done while other requests still wait.
  if (outcome.status === "completed") {
    if (await pendingRunApproval(db, userId, run.runId))
      outcome = { status: "blocked", detail: "Waiting for your approval" }
  }
  // The run's own row, even when a newer run has started since
  await db
    .update(routineRuns)
    .set({
      status: outcome.status,
      detail: routineOutcomeError(outcome),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(routineRuns.id, run.runId),
        eq(routineRuns.userId, userId),
        ne(routineRuns.status, "skipped")
      )
    )
  const rows = await db
    .update(routines)
    .set({
      lastStatus: outcome.status,
      lastError: routineOutcomeError(outcome),
    })
    .where(
      and(
        eq(routines.id, run.routineId),
        eq(routines.userId, userId),
        latestRunIdentity(run.runId, stored?.scheduledAt ?? run.scheduledAt!),
        // A skipped run never posted a message, so nothing can report on it
        inArray(routines.lastStatus, [
          "started",
          "completed",
          "blocked",
          "failed",
        ])
      )
    )
    .returning({ id: routines.id })
  return { updated: rows.length > 0 }
}

// "Run now" from the routine list. A double click inside ten seconds is one run.
export async function runRoutineNow(
  userId: string,
  routineId: string,
  deps: RoutineRunDeps = liveRunDeps
) {
  const routine = await ownedRoutine(userId, routineId)
  const result = await runRoutine(
    routine,
    new Date(Math.floor(Date.now() / 10_000) * 10_000),
    deps
  )
  return { status: result, chatId: routine.chatId }
}

// Claims due routines one at a time and advances each before it runs, so two
// cron runs never take the same one. The post is keyed by the run's message ID
// (the due time), so even a repeated dispatch lands once. A run found stale
// (the worker was down) is recorded as missed instead of run; see
// planDueRun. The next time is computed from the due time, never from now.
export async function dispatchDueRoutines(
  now = new Date(),
  limit = 200,
  deps: RoutineRunDeps = liveRunDeps
) {
  const results: {
    started: number
    skipped: number
    failed: number
    missed?: number
  } = {
    started: 0,
    skipped: 0,
    failed: 0,
  }
  for (let index = 0; index < limit; index++) {
    const claimed = await db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(routines)
        .where(and(eq(routines.enabled, true), lte(routines.nextRunAt, now)))
        .orderBy(asc(routines.nextRunAt))
        .limit(1)
        .for("update", { skipLocked: true })
      if (!row || !row.nextRunAt) return undefined
      const dueAt = row.nextRunAt
      const plan = planDueRun(row, dueAt, now)
      const runId = routineRunMessageId(row.id, dueAt)
      const missed = plan.action === "missed"
      const status = missed ? ("skipped" as const) : ("started" as const)
      const detail = missed ? MISSED_RUN_ERROR : null
      // A manual run can have already claimed this same timestamp. Never
      // reopen its history or send the same occurrence a second time.
      const [fresh] =
        row.lastRunId === runId
          ? []
          : await tx
              .insert(routineRuns)
              .values({
                id: runId,
                routineId: row.id,
                userId: row.userId,
                scheduledAt: dueAt,
                status,
                detail,
              })
              .onConflictDoNothing({ target: routineRuns.id })
              .returning({ id: routineRuns.id })
      await tx
        .update(routines)
        .set({
          nextRunAt: plan.next,
          enabled: plan.next !== null,
          ...(fresh && {
            lastRunAt: dueAt,
            lastRunId: runId,
            lastStatus: status,
            lastError: detail,
          }),
        })
        .where(eq(routines.id, row.id))
      return { row, dueAt, runId, missed, fresh }
    })
    if (!claimed) break
    const { row, dueAt, runId } = claimed
    if (!claimed.fresh) continue
    let postAttempted = false
    try {
      if (claimed.missed) {
        results.missed = (results.missed ?? 0) + 1
        // Quiet on purpose: after an outage this could be every routine
        await recordActivity({
          userId: row.userId,
          kind: "routine_skipped",
          title: `${row.title} didn't run`,
          detail: MISSED_RUN_ERROR,
          botId: row.botId,
          chatId: row.chatId,
          dedupeKey: `${routineRunMessageId(row.id, dueAt)}:missed`,
        })
      } else {
        const result = await runRoutine(
          row,
          dueAt,
          {
            ...deps,
            post: (...args) => {
              postAttempted = true
              return deps.post(...args)
            },
          },
          undefined,
          runId
        )
        results[result]++
      }
    } catch (error) {
      results.failed++
      Sentry.captureException(error, { extra: { routineId: row.id } })
      if (!claimed.missed && !postAttempted) {
        const detail = "Couldn't start the run."
        await db.transaction(async (tx) => {
          await tx
            .update(routines)
            .set({ lastStatus: "failed", lastError: detail })
            .where(
              and(
                eq(routines.id, row.id),
                eq(routines.lastRunId, runId),
                eq(routines.lastStatus, "started")
              )
            )
          await tx
            .update(routineRuns)
            .set({ status: "failed", detail, updatedAt: new Date() })
            .where(
              and(eq(routineRuns.id, runId), eq(routineRuns.status, "started"))
            )
        })
      }
    }
  }
  return results
}

// Chat runs that may still be working on a turn, or about to
const LIVE_CHAT_RUN_STATUSES = [
  "PENDING_VERSION",
  "QUEUED",
  "DEQUEUED",
  "DELAYED",
  "EXECUTING",
  "WAITING",
] as const

export type StoppedRunDeps = {
  // Whether the chat has a run that could still be working on its turn, or
  // undefined when Trigger.dev couldn't say
  chatRunLive: (chatId: string) => Promise<boolean | undefined>
}

async function chatRunLive(chatId: string) {
  try {
    const page = await runs.list(
      {
        taskIdentifier: "chat",
        tag: `chat:${chatId}`,
        status: [...LIVE_CHAT_RUN_STATUSES],
        limit: 1,
      },
      { retry: { maxAttempts: 1 } }
    )
    return page.data.length > 0
  } catch (error) {
    Sentry.logger.warn("Chat run lookup failed", {
      "chat.id": chatId,
      "error.type": error instanceof Error ? error.name : "UnknownError",
    })
    return undefined
  }
}

const liveStoppedRunDeps: StoppedRunDeps = { chatRunLive }

// Closes routine runs whose turn died before it could report (#34): a run
// cancelled, crashed, out of memory or out of time never reaches
// onTurnComplete, so its routine would stay "started" and its owner would
// never hear. A run is judged from when it was posted (its routine_started
// activity), never from when it was due, and closed only once its chat has no
// run left that could still be working on it, or after the longest a turn can
// take (stuckRoutineRunVerdict). Each write is conditional on the run still
// being the routine's latest and still started, so a late report from the
// turn, a newer run, or a second sweep is never overwritten, and the one
// routine_failed event (and push) is keyed like the run's other failure.
export async function closeStoppedRoutineRuns(
  now = new Date(),
  deps: StoppedRunDeps = liveStoppedRunDeps,
  limit = 200
) {
  const result = { stopped: 0, settled: 0 }
  const candidates = await db
    .select()
    .from(routines)
    .where(
      and(
        eq(routines.lastStatus, "started"),
        isNotNull(routines.lastRunAt),
        // Posted no earlier than it was due, so younger ones can't be stale
        lte(
          routines.lastRunAt,
          new Date(now.getTime() - ROUTINE_RUN_START_GRACE_MS)
        )
      )
    )
    .orderBy(asc(routines.lastRunAt))
    .limit(limit)
  const live = new Map<string, Promise<boolean | undefined>>()
  for (const routine of candidates) {
    const scheduledAt = routine.lastRunAt!
    const messageId =
      routine.lastRunId ?? routineRunMessageId(routine.id, scheduledAt)
    try {
      const [posted] = await db
        .select({ createdAt: activityEvents.createdAt })
        .from(activityEvents)
        .where(eq(activityEvents.dedupeKey, messageId))
      const startedAt = posted?.createdAt ?? scheduledAt
      // The time limit alone decides first. Trigger.dev is asked, once per
      // chat, only when its answer could close the run.
      let verdict = stuckRoutineRunVerdict(
        { startedAt, chatRunLive: undefined },
        now
      )
      if (
        verdict === "wait" &&
        stuckRoutineRunVerdict({ startedAt, chatRunLive: false }, now) ===
          "stopped"
      ) {
        let pending = live.get(routine.chatId)
        if (!pending) {
          pending = deps.chatRunLive(routine.chatId)
          live.set(routine.chatId, pending)
        }
        verdict = stuckRoutineRunVerdict(
          { startedAt, chatRunLive: await pending },
          now
        )
      }
      if (verdict === "wait") continue

      const stillStarted = and(
        eq(routines.id, routine.id),
        latestRunIdentity(messageId, scheduledAt),
        eq(routines.lastStatus, "started")
      )
      // The turn may have committed its history but lost the summary, or
      // only its activity. Reconcile both rows under the same locks.
      const resolution = await db.transaction(async (tx) => {
        const [active] = await tx
          .select({ id: routines.id })
          .from(routines)
          .where(stillStarted)
          .for("update")
        if (!active) return
        const ownsRun = and(
          eq(routineRuns.id, messageId),
          eq(routineRuns.userId, routine.userId),
          eq(routineRuns.routineId, routine.id)
        )
        const [history] = await tx
          .select({ status: routineRuns.status, detail: routineRuns.detail })
          .from(routineRuns)
          .where(ownsRun)
          .for("update")
        let status: RunStatus | undefined =
          history?.status === "started" ? undefined : history?.status
        let detail = history?.detail ?? null
        if (!status && parseRoutineRunMessageId(messageId)) {
          const [report] = await tx
            .select({ kind: activityEvents.kind })
            .from(activityEvents)
            .where(
              and(
                eq(activityEvents.userId, routine.userId),
                eq(activityEvents.chatId, routine.chatId),
                eq(activityEvents.routineRunId, messageId),
                inArray(activityEvents.kind, [
                  "work_finished",
                  "work_failed",
                  "question_asked",
                ]),
                gte(activityEvents.createdAt, startedAt)
              )
            )
            .orderBy(desc(activityEvents.createdAt), desc(activityEvents.id))
            .limit(1)
          status = report && reportedRoutineStatus(report.kind)
          if (
            status === "completed" &&
            (await pendingRunApproval(tx, routine.userId, messageId))
          ) {
            status = "blocked"
            detail = "Waiting for your approval"
          } else if (status) detail = routineOutcomeError({ status })
        }
        const result = status ? "settled" : "stopped"
        if (!status) {
          status = "failed"
          detail = STOPPED_RUN_ERROR
        }
        await tx
          .update(routines)
          .set({ lastStatus: status, lastError: detail })
          .where(stillStarted)
        await tx
          .update(routineRuns)
          .set({ status, detail, updatedAt: new Date() })
          .where(and(ownsRun, eq(routineRuns.status, "started")))
        return result
      })
      if (!resolution) continue
      result[resolution]++
      if (resolution === "settled") continue
      const title = `${routine.title} didn't finish`
      await recordActivity(
        {
          userId: routine.userId,
          kind: "routine_failed",
          title,
          detail: STOPPED_RUN_ERROR,
          botId: routine.botId,
          chatId: routine.chatId,
          dedupeKey: `${messageId}:failed`,
        },
        stoppedRunIsRecent(startedAt, now)
          ? {
              title,
              body: `${STOPPED_RUN_ERROR} Open the chat to run it again.`,
              path: `/chats/${routine.chatId}`,
            }
          : undefined
      )
    } catch (error) {
      Sentry.captureException(error, { extra: { routineId: routine.id } })
    }
  }
  return result
}

export type RoutineEvent = {
  // Composio's webhook ID: the same on every redelivery
  webhookId: string
  triggerId: string
  triggerSlug: string
  userId: string
  connectedAccountId?: string
  payload: unknown
}

// An app event for an event routine (/api/webhooks/composio). Runs the
// routine once per delivery, at most EVENT_RUNS_PER_DAY times a day.
export async function dispatchRoutineEvent(
  event: RoutineEvent,
  deps: RoutineRunDeps = liveRunDeps,
  triggers: RoutineTriggers = routineTriggers,
  now = new Date()
) {
  const admission = await db.transaction(async (tx) => {
    const [routine] = await tx
      .select()
      .from(routines)
      .where(
        and(
          eq(routines.triggerId, event.triggerId),
          eq(routines.userId, event.userId)
        )
      )
      .for("update")
    if (!routine) return { status: "unknown" as const }
    if (
      routine.schedule.kind !== "event" ||
      routine.schedule.trigger !== event.triggerSlug ||
      (event.connectedAccountId &&
        routine.triggerAccountId &&
        event.connectedAccountId !== routine.triggerAccountId)
    )
      return { status: "mismatch" as const }
    if (!routine.enabled) return { status: "paused" as const }
    const [fresh] = await tx
      .insert(routineEvents)
      .values({
        id: event.webhookId,
        routineId: routine.id,
        createdAt: now,
      })
      .onConflictDoNothing()
      .returning({ id: routineEvents.id })
    if (!fresh) return { status: "duplicate" as const }
    const [{ total }] = await tx
      .select({ total: count() })
      .from(routineRuns)
      .where(
        and(
          eq(routineRuns.routineId, routine.id),
          gte(routineRuns.createdAt, new Date(now.getTime() - 86_400_000))
        )
      )
    if (total >= EVENT_RUNS_PER_DAY)
      return { status: "capped" as const, routine }
    const runId = `routine_event_${routine.id}_${teamOperationId(event.userId, routine.id, event.webhookId)}`
    await tx.insert(routineRuns).values({
      id: runId,
      routineId: routine.id,
      userId: routine.userId,
      scheduledAt: now,
      createdAt: now,
      status: "started",
    })
    await tx
      .update(routineEvents)
      .set({ runId })
      .where(eq(routineEvents.id, event.webhookId))
    await tx
      .update(routines)
      .set({
        lastRunId: runId,
        lastRunAt: now,
        lastStatus: "started",
        lastError: null,
      })
      .where(eq(routines.id, routine.id))
    return { status: "reserved" as const, routine, runId }
  })
  if (admission.status === "unknown") {
    await triggers.remove(event.triggerId).catch((error: unknown) =>
      Sentry.captureException(error, {
        extra: { triggerId: event.triggerId },
      })
    )
  }
  if (admission.status !== "reserved" && admission.status !== "capped")
    return admission.status
  const { routine } = admission
  const runId = admission.status === "reserved" ? admission.runId : undefined
  let postAttempted = false
  try {
    if (admission.status === "capped") {
      const title = `${routine.title} is paused until tomorrow`
      const detail = `It ran ${EVENT_RUNS_PER_DAY} times in the last day, the most an event routine runs. Later events are skipped until then.`
      await recordActivity(
        {
          userId: routine.userId,
          kind: "routine_skipped",
          title,
          detail,
          botId: routine.botId,
          chatId: routine.chatId,
          dedupeKey: `${routine.id}:capped:${now.toISOString().slice(0, 10)}`,
        },
        { title, body: detail, path: "/activity" }
      )
      return "capped" as const
    }

    return await runRoutine(
      routine,
      now,
      {
        ...deps,
        post: (...args) => {
          postAttempted = true
          return deps.post(...args)
        },
      },
      { trigger: event.triggerSlug, payload: event.payload },
      runId
    )
  } catch (error) {
    // Once posting was attempted, delivery is ambiguous even if a later
    // activity write fails. Only a pre-dispatch failure is safe to retry.
    if (!postAttempted)
      await db.transaction(async (tx) => {
        const [current] = await tx
          .select()
          .from(routines)
          .where(
            and(eq(routines.id, routine.id), eq(routines.userId, event.userId))
          )
          .for("update")
        if (!current) return
        if (runId) {
          const removed = await tx
            .delete(routineRuns)
            .where(
              and(
                eq(routineRuns.id, runId),
                eq(routineRuns.userId, event.userId),
                eq(routineRuns.status, "started"),
                eq(routineRuns.spent, 0),
                sql`cardinality(${routineRuns.spentKeys}) = 0`
              )
            )
            .returning({ id: routineRuns.id })
          if (!removed.length) return
          if (current.lastRunId === runId) {
            const [latest] = await tx
              .select()
              .from(routineRuns)
              .where(eq(routineRuns.routineId, routine.id))
              .orderBy(desc(routineRuns.createdAt), desc(routineRuns.id))
              .limit(1)
            await tx
              .update(routines)
              .set({
                lastRunId: latest?.id ?? null,
                lastRunAt: latest?.scheduledAt ?? null,
                lastStatus: latest?.status ?? null,
                lastError: latest?.detail ?? null,
              })
              .where(eq(routines.id, routine.id))
          }
        }
        await tx
          .delete(routineEvents)
          .where(
            and(
              eq(routineEvents.id, event.webhookId),
              eq(routineEvents.routineId, routine.id),
              runId
                ? eq(routineEvents.runId, runId)
                : isNull(routineEvents.runId)
            )
          )
      })
    throw error
  }
}
