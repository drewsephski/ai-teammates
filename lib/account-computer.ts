import { randomUUID } from "node:crypto"
import { setTimeout as sleepFor } from "node:timers/promises"
import * as Sentry from "@sentry/node"
import { and, eq, isNotNull, isNull, lte, or, sql } from "drizzle-orm"

import { db } from "@/db"
import { bots, computers } from "@/db/schema"
import {
  COMPUTER_CONTROL_INTERRUPTED,
  computerControlView,
  humanLeaseKey,
  isHumanLease,
  parseHumanLease,
  resumeHandoff,
  takeControlDecision,
  type ComputerControl,
  type HumanLeaseMode,
} from "@/lib/computer-control-policy"
import {
  isLeaseHolderGone,
  LEASE_POLL_MS,
  LEASE_WAIT_MS,
  leaseExpiry,
  leaseRunId,
  type LeaseHolder,
} from "@/lib/computer-lease-policy"
import type { Retention } from "@/lib/sandbox-metering"
import {
  isRetentionExpired,
  type RetentionRow,
} from "@/lib/computer-retention-policy"
import {
  createAccountSandbox,
  deleteSandbox,
  isLegacyTemplate,
  meterSandbox,
  pauseComputer,
  sandboxExists,
  sandboxTemplateName,
} from "@/lib/e2b"
import { withSandboxLock } from "@/lib/sandbox-lock"
import { LOW_ALLOWANCE_SECONDS, SANDBOX_BUSY_ERROR } from "@/lib/sandbox-policy"
import { getUsage } from "@/lib/usage"

// Every person has one computer, shared by all their bots. Importable from
// Trigger.dev and plain Node: no next/*, @sentry/nextjs or server-only.

// The provider calls, injectable so tests need no network.
export type ComputerProvider = {
  create: (userId: string) => Promise<string>
  remove: (sandboxId: string) => Promise<unknown>
  exists: (sandboxId: string) => Promise<boolean>
  pause: (sandboxId: string) => Promise<unknown>
  // The template the computer was made from, when the provider says
  template?: (sandboxId: string) => Promise<string | null>
}

const e2b: ComputerProvider = {
  create: createAccountSandbox,
  remove: deleteSandbox,
  exists: sandboxExists,
  pause: pauseComputer,
  template: sandboxTemplateName,
}

const lockKey = (userId: string) => `computer:${userId}`

// The person still has a bot. Account deletion removes every bot before its
// computer step, so this is what refuses a turn still running meanwhile.
const hasBot = (userId: string) =>
  sql`exists (select 1 from ${bots} where ${bots.userId} = ${userId})`

// Only while the person still has a bot: a turn still running during account
// deletion must not bring the computer back. One statement, so a deletion
// can't land between the check and the insert. A row that already exists
// counts only while a bot does too: a turn that took the lease before the
// bots went must not reach the provider afterwards.
async function ensureRow(userId: string) {
  await db
    .insert(computers)
    .select(
      db
        .select({
          userId: bots.userId,
          sandboxId: sql<null>`null`.as("sandbox_id"),
          leaseBotId: sql<null>`null`.as("lease_bot_id"),
          leaseChatId: sql<null>`null`.as("lease_chat_id"),
          leaseRunKey: sql<null>`null`.as("lease_run_key"),
          leaseExpiresAt: sql<null>`null`.as("lease_expires_at"),
          lastUsedAt: sql<null>`null`.as("last_used_at"),
          createdAt: sql<Date>`now()`.as("created_at"),
          updatedAt: sql<Date>`now()`.as("updated_at"),
        })
        .from(bots)
        .where(eq(bots.userId, userId))
        .limit(1)
    )
    .onConflictDoNothing()
  const [row] = await db
    .select({ userId: computers.userId })
    .from(computers)
    .where(and(eq(computers.userId, userId), hasBot(userId)))
  if (!row) throw new Error("Bot not found")
}

export async function accountComputerId(userId: string) {
  const [row] = await db
    .select({ sandboxId: computers.sandboxId })
    .from(computers)
    .where(eq(computers.userId, userId))
  return row?.sandboxId ?? null
}

// A viewer connecting or opening the screen is use too (a lease is the other).
export async function touchComputer(userId: string, now = Date.now()) {
  await db
    .update(computers)
    .set({ lastUsedAt: new Date(now) })
    .where(eq(computers.userId, userId))
}

// Serialized with reset and delete. No fake or placeholder computer IDs.
// A computer made from E2B's stock template before krafty-desktop existed is
// replaced by one from the template on its next use: its shell isn't
// isolated and its browser can't be read, so bots can't work on it. Its
// files and sign-ins don't carry over. The caller's own lease (runKey) never
// blocks the replacement; another turn's does.
export async function ensureAccountComputer(
  userId: string,
  provider: ComputerProvider = e2b,
  options: { runKey?: string } = {}
) {
  return withSandboxLock(lockKey(userId), async () => {
    await ensureRow(userId)
    const existing = await accountComputerId(userId)
    if (existing) {
      if (!provider.template) return existing
      const legacy = await provider
        .template(existing)
        .then(isLegacyTemplate)
        .catch(() => false)
      if (!legacy) return existing
      const held = await holderOf(userId)
      const inUse =
        held?.runKey &&
        held.expiresAt &&
        held.expiresAt.getTime() > Date.now() &&
        held.runKey !== options.runKey
      if (inUse) return existing
      return replaceLegacyComputer(userId, existing, provider)
    }
    const sandboxId = await provider.create(userId)
    let deleted = false
    try {
      const [saved] = await db
        .update(computers)
        // A new computer counts as used now, so the 30-day free retention
        // clock starts at provisioning, not at an older row's creation.
        // Registering also needs a bot: once the account's bots are gone
        // (account deletion) a computer can never be registered again, even
        // by a provisioning that started earlier.
        .set({ sandboxId, lastUsedAt: new Date(), updatedAt: new Date() })
        .where(
          and(
            eq(computers.userId, userId),
            isNull(computers.sandboxId),
            hasBot(userId)
          )
        )
        .returning({ userId: computers.userId })
      if (saved) return sandboxId
      // Registered meanwhile (account deleted, or another writer): keep theirs.
      const winner = await accountComputerId(userId)
      await provider.remove(sandboxId).catch((cleanupError: unknown) =>
        Sentry.captureException(cleanupError, {
          extra: { userId, sandboxId },
        })
      )
      if (winner) return winner
      deleted = true
    } catch (error) {
      // Postgres may commit even if the UPDATE response is lost. Do not delete
      // the computer until we know it did not become the registered one.
      let current
      try {
        current = await accountComputerId(userId)
      } catch (lookupError) {
        Sentry.captureException(lookupError, { extra: { userId, sandboxId } })
        Sentry.captureException(error, { extra: { userId, sandboxId } })
        throw error
      }
      if (current === sandboxId) return sandboxId
      if (current) return current
      await provider.remove(sandboxId).catch((cleanupError: unknown) =>
        Sentry.captureException(cleanupError, {
          extra: { userId, sandboxId },
        })
      )
      throw error
    }
    // The row went with the account; the new computer was already removed
    if (deleted) throw new Error("Your account was deleted.")
    return sandboxId
  })
}

// Under the account lock. The new computer is registered before the old one
// goes, so a lost response never leaves the account without a computer; an
// old computer that can't be removed is reported for the orphan cleanup.
async function replaceLegacyComputer(
  userId: string,
  oldId: string,
  provider: ComputerProvider
) {
  const id = await provider.create(userId)
  let registered = false
  try {
    const [updated] = await db
      .update(computers)
      .set({ sandboxId: id, lastUsedAt: new Date(), updatedAt: new Date() })
      .where(
        and(
          eq(computers.userId, userId),
          eq(computers.sandboxId, oldId),
          hasBot(userId)
        )
      )
      .returning({ userId: computers.userId })
    registered = !!updated
  } catch (error) {
    registered = (await accountComputerId(userId).catch(() => null)) === id
    if (!registered) {
      await provider
        .remove(id)
        .catch((cleanupError: unknown) =>
          Sentry.captureException(cleanupError, { extra: { userId, id } })
        )
      throw error
    }
  }
  if (!registered) {
    // Changed meanwhile (reset, deletion): keep what's registered now
    await provider
      .remove(id)
      .catch((cleanupError: unknown) =>
        Sentry.captureException(cleanupError, { extra: { userId, id } })
      )
    return (await accountComputerId(userId)) ?? oldId
  }
  Sentry.captureMessage("Replaced a computer from the stock template", {
    level: "info",
    extra: { userId, oldId, id },
  })
  await provider
    .remove(oldId)
    .catch((error: unknown) =>
      Sentry.captureException(error, { extra: { userId, oldId } })
    )
  return id
}

type LeaseOptions = {
  waitMs?: number
  pollMs?: number
  sleep?: (ms: number) => Promise<void>
  now?: () => number
  // How long the call about to run may take (leaseExpiry)
  holdMs?: number
}

async function holderOf(userId: string) {
  const [row] = await db
    .select({
      botId: computers.leaseBotId,
      chatId: computers.leaseChatId,
      name: bots.name,
      expiresAt: computers.leaseExpiresAt,
      runKey: computers.leaseRunKey,
    })
    .from(computers)
    // Owner-scoped: a bot of another account never names itself here
    .leftJoin(
      bots,
      and(eq(bots.id, computers.leaseBotId), eq(bots.userId, userId))
    )
    .where(eq(computers.userId, userId))
  return row ?? null
}

// One atomic UPDATE takes or renews the lease; a held, unexpired lease of
// another turn updates nothing. Waits up to waitMs, then reports the holder.
export async function acquireComputerLease(
  userId: string,
  holder: LeaseHolder,
  options: LeaseOptions = {}
): Promise<
  { ok: true } | { ok: false; heldBy: { botId: string; name: string } }
> {
  const waitMs = options.waitMs ?? LEASE_WAIT_MS
  const pollMs = options.pollMs ?? LEASE_POLL_MS
  const sleep = options.sleep ?? ((ms: number) => sleepFor(ms).then(() => {}))
  const clock = options.now ?? Date.now
  await ensureRow(userId)
  const polls = pollMs > 0 ? Math.ceil(waitMs / pollMs) : 0
  for (let attempt = 0; ; attempt++) {
    const now = clock()
    const at = new Date(now)
    const expiry = leaseExpiry(now, options.holdMs).toISOString()
    const [taken] = await db
      .update(computers)
      .set({
        leaseBotId: holder.botId,
        leaseChatId: holder.chatId,
        leaseRunKey: holder.runKey,
        // A renewal never shortens this turn's own lease: a parallel call
        // from the same step may still be running a long command
        leaseExpiresAt: sql`CASE WHEN ${computers.leaseRunKey} = ${holder.runKey} AND ${computers.leaseExpiresAt} > ${expiry}::timestamptz THEN ${computers.leaseExpiresAt} ELSE ${expiry}::timestamptz END`,
        lastUsedAt: at,
        updatedAt: at,
      })
      .where(
        and(
          eq(computers.userId, userId),
          or(
            isNull(computers.leaseRunKey),
            eq(computers.leaseRunKey, holder.runKey),
            isNull(computers.leaseExpiresAt),
            lte(computers.leaseExpiresAt, at)
          )
        )
      )
      .returning({ userId: computers.userId })
    if (taken) return { ok: true }
    const heldNow = await holderOf(userId)
    // The person has the computer. Don't wait out their lease.
    if (
      heldNow?.runKey &&
      isHumanLease(heldNow.runKey) &&
      heldNow.expiresAt &&
      heldNow.expiresAt.getTime() > now
    )
      return { ok: false, heldBy: { botId: "", name: "you" } }
    if (attempt >= polls) break
    await sleep(pollMs)
  }
  const held = await holderOf(userId)
  return {
    ok: false,
    heldBy: {
      botId: held?.botId ?? "",
      name: held?.name ?? "Another bot",
    },
  }
}

// Extends a lease this turn still holds, counting from now, and never takes a
// free or another turn's lease: after a call ends, a turn that already
// released the computer (a stopped turn) must not take it back.
export async function renewComputerLease(
  userId: string,
  runKey: string,
  now = Date.now()
) {
  const at = new Date(now)
  const expiry = leaseExpiry(now).toISOString()
  const [renewed] = await db
    .update(computers)
    .set({
      leaseExpiresAt: sql`GREATEST(${computers.leaseExpiresAt}, ${expiry}::timestamptz)`,
      lastUsedAt: at,
      updatedAt: at,
    })
    .where(and(eq(computers.userId, userId), eq(computers.leaseRunKey, runKey)))
    .returning({ userId: computers.userId })
  return !!renewed
}

// Any unexpired lease, including the person's, so a turn that was cancelled
// when they took control does not pause the machine out from under them.
async function activeLease(userId: string) {
  const held = await holderOf(userId)
  if (
    !held?.runKey ||
    !held.expiresAt ||
    held.expiresAt.getTime() <= Date.now()
  )
    return null
  return held.runKey
}

function leaseSnapshot(
  held: {
    runKey: string | null
    chatId: string | null
    botId: string | null
    name: string | null
    expiresAt: Date | null
  } | null,
  now: number
): ComputerControl {
  return computerControlView(
    {
      runKey: held?.runKey ?? null,
      chatId: held?.chatId ?? null,
      botId: held?.botId ?? null,
      name: held?.name ?? null,
      expiresAt: held?.expiresAt ?? null,
    },
    now
  )
}

export async function readComputerControl(userId: string, now = Date.now()) {
  return leaseSnapshot(await holderOf(userId), now)
}

// Swaps the lease to the person in one update. The replaced agent run id is
// returned so the caller can cancel that run; releasing the old key afterward
// no longer matches, so the person's lease stays.
export async function takeHumanComputerLease(
  userId: string,
  chatId: string,
  now = Date.now(),
  signal?: AbortSignal,
  isLive = () => true,
  leaseId?: string
) {
  const disconnected = () => signal?.aborted || !isLive()
  const assertConnected = () => {
    if (disconnected()) throw new Error(COMPUTER_CONTROL_INTERRUPTED)
  }
  assertConnected()
  const { current, decision, control } = await db.transaction(async (tx) => {
    const [current] = await tx
      .select({
        runKey: computers.leaseRunKey,
        chatId: computers.leaseChatId,
        botId: computers.leaseBotId,
        expiresAt: computers.leaseExpiresAt,
        lastUsedAt: computers.lastUsedAt,
      })
      .from(computers)
      .where(eq(computers.userId, userId))
      .for("update")
    assertConnected()
    if (!current) throw new Error("Your computer has not been provisioned yet.")
    if (leaseId && parseHumanLease(current.runKey)?.mode === "resuming")
      throw new Error(SANDBOX_BUSY_ERROR)
    const decision = takeControlDecision(
      current,
      chatId,
      now,
      leaseId ?? randomUUID(),
      leaseId !== undefined
    )
    const at = new Date(now)
    const expiry = leaseExpiry(now)
    await tx
      .update(computers)
      .set({
        leaseBotId: decision.botId,
        leaseChatId: decision.chatId,
        leaseRunKey: decision.runKey,
        leaseExpiresAt: expiry,
        lastUsedAt: at,
        updatedAt: at,
      })
      .where(eq(computers.userId, userId))
    assertConnected()
    return {
      current,
      decision,
      control: computerControlView(
        {
          runKey: decision.runKey,
          chatId: decision.chatId,
          botId: null,
          name: null,
          expiresAt: expiry,
        },
        now
      ),
    }
  })
  // The viewer may close while the database acknowledges commit. Undo only
  // our own write and leave any newer holder alone. The caller cannot cancel
  // the displaced bot unless this function returns a confirmed grant.
  if (disconnected()) {
    if (decision.runKey !== current.runKey)
      await db
        .update(computers)
        .set({
          leaseRunKey: current.runKey,
          leaseChatId: current.chatId,
          leaseBotId: current.botId,
          leaseExpiresAt: current.expiresAt,
          lastUsedAt: current.lastUsedAt,
        })
        .where(
          and(
            eq(computers.userId, userId),
            eq(computers.leaseRunKey, decision.runKey)
          )
        )
    throw new Error(COMPUTER_CONTROL_INTERRUPTED)
  }
  return { replacedRunId: decision.replacedRunId, control }
}

// Extends the person's lease while a viewer is connected. An agent lease is
// left to the turn that holds it.
export async function renewHumanComputerLease(
  userId: string,
  now = Date.now()
) {
  const held = await holderOf(userId)
  if (!held?.runKey || !held.expiresAt || !isHumanLease(held.runKey))
    return false
  return renewComputerLease(userId, held.runKey, now)
}

// This turn still holds the computer. A human lease, a different turn, or a
// read that fails the caller is not held: in-flight work must stop.
export async function computerLeaseHeld(
  userId: string,
  runKey: string,
  now = Date.now()
) {
  const held = await holderOf(userId)
  return (
    !!held?.runKey &&
    held.runKey === runKey &&
    !!held.expiresAt &&
    held.expiresAt.getTime() > now
  )
}

// One winner moves an interrupted lease to `resuming` and returns the chat,
// the bot, and the stable message id. A lease already resuming returns the
// same id so a retry posts the same message. Anything else returns null.
export async function claimHumanResume(
  userId: string,
  now = Date.now(),
  leaseId?: string
) {
  return db.transaction(async (tx) => {
    const [current] = await tx
      .select({
        runKey: computers.leaseRunKey,
        chatId: computers.leaseChatId,
        botId: computers.leaseBotId,
        expiresAt: computers.leaseExpiresAt,
      })
      .from(computers)
      .where(eq(computers.userId, userId))
      .for("update")
    if (!current?.runKey) return null
    if (leaseId && parseHumanLease(current.runKey)?.token !== leaseId)
      return null
    const handoff = resumeHandoff(
      {
        runKey: current.runKey,
        chatId: current.chatId,
        botId: current.botId,
        name: null,
        expiresAt: current.expiresAt,
      },
      now
    )
    if (!handoff) return null
    if (handoff.fromKey !== handoff.resumingKey) {
      const [updated] = await tx
        .update(computers)
        .set({ leaseRunKey: handoff.resumingKey, updatedAt: new Date(now) })
        .where(
          and(
            eq(computers.userId, userId),
            eq(computers.leaseRunKey, handoff.fromKey)
          )
        )
        .returning({ userId: computers.userId })
      if (!updated) return null
    }
    return handoff
  })
}

// The resume message did not land, and the computer is free again. Put the
// interrupted lease back so a retry posts the same message id. A lease someone
// else took in the meantime is left alone.
export async function restoreHumanResume(
  userId: string,
  handoff: { fromKey: string; chatId: string; botId: string | null },
  now = Date.now()
) {
  return db.transaction(async (tx) => {
    const [current] = await tx
      .select({
        runKey: computers.leaseRunKey,
        expiresAt: computers.leaseExpiresAt,
      })
      .from(computers)
      .where(eq(computers.userId, userId))
      .for("update")
    if (!current) return false
    if (
      current.runKey &&
      (!current.expiresAt || current.expiresAt.getTime() > now)
    )
      return false
    const at = new Date(now)
    const [restored] = await tx
      .update(computers)
      .set({
        leaseRunKey: humanLeaseKey(
          handoff.chatId,
          "released",
          parseHumanLease(handoff.fromKey)?.token
        ),
        leaseChatId: handoff.chatId,
        leaseBotId: handoff.botId,
        leaseExpiresAt: null,
        updatedAt: at,
      })
      .where(eq(computers.userId, userId))
      .returning({ userId: computers.userId })
    return !!restored
  })
}

// The last viewer leaving frees an idle computer. An interrupted task stays
// until Resume or the lease lapses, and an agent lease stays with its turn.
// `release` from the control bar also clears an interrupted lease.
export async function releaseHumanComputerLease(
  userId: string,
  modes: readonly HumanLeaseMode[] = ["idle"],
  leaseId?: string,
  stillUnwatched = () => true
) {
  const held = await holderOf(userId)
  const human = parseHumanLease(held?.runKey)
  if (!held?.runKey || !human || !modes.includes(human.mode)) return false
  if ((leaseId && human.token !== leaseId) || !stillUnwatched()) return false
  if (leaseId && human.mode === "interrupted") {
    const [released] = await db
      .update(computers)
      .set({
        leaseRunKey: humanLeaseKey(human.chatId, "released", leaseId),
        leaseExpiresAt: null,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(computers.userId, userId),
          eq(computers.leaseRunKey, held.runKey)
        )
      )
      .returning({ userId: computers.userId })
    return !!released
  }
  return releaseComputerLease(userId, held.runKey)
}

export async function releaseComputerLease(userId: string, runKey: string) {
  const [released] = await db
    .update(computers)
    .set({
      leaseBotId: null,
      leaseChatId: null,
      leaseRunKey: null,
      leaseExpiresAt: null,
      updatedAt: new Date(),
    })
    .where(and(eq(computers.userId, userId), eq(computers.leaseRunKey, runKey)))
    .returning({ userId: computers.userId })
  return !!released
}

type Executor = Pick<typeof db, "update">

// Frees the computer when the chat or bot holding it is deleted. Call it in
// the deleting transaction, before the delete: the foreign keys only null the
// holder and leave the run key and expiry, which would keep the computer
// locked for the person's other chats until the lease ran out.
export async function releaseLeaseHeldBy(
  executor: Executor,
  userId: string,
  holder: { chatId: string } | { botId: string }
) {
  await executor
    .update(computers)
    .set({
      leaseBotId: null,
      leaseChatId: null,
      leaseRunKey: null,
      leaseExpiresAt: null,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(computers.userId, userId),
        "chatId" in holder
          ? eq(computers.leaseChatId, holder.chatId)
          : eq(computers.leaseBotId, holder.botId)
      )
    )
}

// Only an unexpired lease counts as the computer being in use.
export async function computerInUseBy(userId: string, now = Date.now()) {
  const held = await holderOf(userId)
  if (!held?.runKey || !held.expiresAt || held.expiresAt.getTime() <= now)
    return null
  // A person typing is not a bot. Installed apps keep showing nobody.
  if (isHumanLease(held.runKey)) return null
  return { botId: held.botId ?? "", name: held.name ?? "Another bot" }
}

// Reset is explicit and only available for a definitively missing computer.
// Recheck under the account lock (a missing computer has no tool to wait for); concurrent resets adopt the same replacement
// when the caller passes the ID it saw.
export async function resetAccountComputer(
  userId: string,
  seenId?: string,
  provider: ComputerProvider = e2b
) {
  return withSandboxLock(lockKey(userId), async () => {
    const oldId = await accountComputerId(userId)
    if (!oldId) throw new Error("Your computer has not been provisioned yet.")
    if (seenId && oldId !== seenId) return oldId
    if (await provider.exists(oldId))
      throw new Error(
        "The computer still exists. Reconnect instead of resetting it."
      )
    // Not while the account is being deleted (its bots went first)
    await ensureRow(userId)
    const id = await provider.create(userId)
    try {
      const [updated] = await db
        .update(computers)
        .set({
          sandboxId: id,
          leaseBotId: null,
          leaseChatId: null,
          leaseRunKey: null,
          leaseExpiresAt: null,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(computers.userId, userId),
            eq(computers.sandboxId, oldId),
            hasBot(userId)
          )
        )
        .returning({ userId: computers.userId })
      if (!updated) throw new Error("Computer changed while resetting it")
      return id
    } catch (error) {
      // An UPDATE response can be lost after Postgres committed. Never kill a
      // replacement which has already become the registered computer.
      let current
      try {
        current = await accountComputerId(userId)
      } catch (lookupError) {
        // Provisioning already paused it; leave uncertain ownership for review.
        Sentry.captureException(lookupError, { extra: { userId, id } })
        Sentry.captureException(error, { extra: { userId, id } })
        throw error
      }
      if (current === id) return id
      await provider
        .remove(id)
        .catch((cleanupError: unknown) =>
          Sentry.captureException(cleanupError, { extra: { userId, id } })
        )
      throw error
    }
  })
}

export async function pauseAccountComputer(
  userId: string,
  provider: ComputerProvider = e2b
) {
  const sandboxId = await accountComputerId(userId)
  if (sandboxId) await provider.pause(sandboxId)
}

// The deleteAccount step: kills the sandbox (metering it first) and drops the row.
export async function deleteAccountComputer(
  userId: string,
  provider: ComputerProvider = e2b
) {
  await withSandboxLock(lockKey(userId), async () => {
    const sandboxId = await accountComputerId(userId)
    if (sandboxId) await provider.remove(sandboxId)
    await db.delete(computers).where(eq(computers.userId, userId))
  })
}

// Owners for metering: every registered computer.
export async function listComputerOwners() {
  return db
    .select({
      sandboxId: sql<string>`${computers.sandboxId}`,
      userId: computers.userId,
    })
    .from(computers)
    .where(isNotNull(computers.sandboxId))
}

type AllowanceDeps = {
  provider?: ComputerProvider
  // Brings metering up to date; false when the provider no longer has it
  meter?: (sandboxId: string) => Promise<boolean>
  remainingSeconds?: (userId: string) => Promise<number | null>
  inUse?: (userId: string) => Promise<unknown>
  thresholdSeconds?: number
}

// Called at a turn's end, after the turn's lease is released. Pauses the
// account's computer right away when little or no computer time is left
// (60 seconds or less), instead of letting it idle until the provider's
// timeout. Leaves it running when another turn holds it. Metering is brought
// up to date first, so the decision uses the real figure. Returns whether it
// paused and the seconds left (null when unknown).
export async function pauseComputerIfLowAllowance(
  userId: string,
  deps: AllowanceDeps = {}
) {
  const provider = deps.provider ?? e2b
  const sandboxId = await accountComputerId(userId)
  if (!sandboxId) return { paused: false, remainingSeconds: null }
  if (await (deps.inUse ?? activeLease)(userId))
    return { paused: false, remainingSeconds: null }
  const present = await (deps.meter ?? meterSandbox)(sandboxId)
  if (!present) return { paused: false, remainingSeconds: null }
  const remainingSeconds = await (
    deps.remainingSeconds ??
    (async (id: string) => (await getUsage(id))?.remaining.sandbox ?? null)
  )(userId)
  if (
    remainingSeconds === null ||
    remainingSeconds > (deps.thresholdSeconds ?? LOW_ALLOWANCE_SECONDS)
  )
    return { paused: false, remainingSeconds }
  await provider.pause(sandboxId)
  return { paused: true, remainingSeconds }
}

// Frees the computers whose holding turn died mid-turn (#34). A cancelled or
// crashed chat run never reaches onTurnComplete, so its lease would stand
// until it lapsed and the computer would run, and bill, until the provider's
// idle pause, consuming the account's remaining allowance. Run by the
// metering cron each minute. The release is keyed on the dead turn's run key,
// so a turn that has taken the computer since is untouched, and then the
// computer is paused as that turn's end would have (pauseComputerIfLowAllowance,
// which leaves it running if another turn holds it now).
export async function releaseStoppedComputerLeases(deps: {
  // The Trigger.dev run's status. A failure counts as unknown: nothing is done.
  runStatus: (runId: string) => Promise<string | undefined>
  tier: (userId: string) => Promise<"free" | "paid" | undefined>
  allowance?: Omit<AllowanceDeps, "thresholdSeconds">
  now?: () => number
  report?: (error: unknown, userId: string) => void
}) {
  const held = await db
    .select({
      userId: computers.userId,
      runKey: computers.leaseRunKey,
      expiresAt: computers.leaseExpiresAt,
    })
    .from(computers)
    .where(
      and(isNotNull(computers.leaseRunKey), isNotNull(computers.sandboxId))
    )
  const result = { released: 0, paused: 0 }
  for (const lease of held) {
    const runKey = lease.runKey!
    const runId = leaseRunId(runKey)
    if (!runId) continue
    const status = await deps.runStatus(runId).catch(() => undefined)
    if (!isLeaseHolderGone(lease, status, deps.now?.() ?? Date.now())) continue
    try {
      const [released] = await db
        .update(computers)
        .set({
          leaseBotId: null,
          leaseChatId: null,
          leaseRunKey: null,
          leaseExpiresAt: null,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(computers.userId, lease.userId),
            eq(computers.leaseRunKey, runKey)
          )
        )
        .returning({ userId: computers.userId })
      if (!released) continue
      result.released++
      const tier = await deps.tier(lease.userId)
      const { paused } = await pauseComputerIfLowAllowance(lease.userId, {
        ...deps.allowance,
        thresholdSeconds: tier === "free" ? Infinity : LOW_ALLOWANCE_SECONDS,
      })
      if (paused) result.paused++
    } catch (error) {
      deps.report?.(error, lease.userId)
    }
  }
  return result
}

// Free-plan retention: every registered computer with what the policy needs
export async function listComputerRetentionRows(): Promise<RetentionRow[]> {
  const rows = await db
    .select({
      userId: computers.userId,
      sandboxId: computers.sandboxId,
      lastUsedAt: computers.lastUsedAt,
      createdAt: computers.createdAt,
      leaseExpiresAt: computers.leaseExpiresAt,
    })
    .from(computers)
    .where(isNotNull(computers.sandboxId))
  return rows.flatMap((row) =>
    row.sandboxId ? [{ ...row, sandboxId: row.sandboxId }] : []
  )
}

// Deletes the account's expired, paused computer and clears its row, so the
// next use provisions a new, empty one. Rechecks everything under the account
// lock: a turn that took the computer since the list was read keeps it. Safe
// to run again: a computer already gone from the provider is no error.
export async function expireAccountComputer(
  userId: string,
  sandboxId: string,
  options: {
    provider?: ComputerProvider
    now?: number
    // The provider's view of the computer, read after the lock is held
    isPaused?: (sandboxId: string) => Promise<boolean>
    // Whether the owner is on the free plan, asked of Clerk directly (never a
    // cached plan) after the lock is held and right before the kill. Required:
    // deleting is irreversible. An answer that is not a plain yes, or that
    // fails, keeps the computer.
    confirmFree: () => Promise<boolean>
    report?: (error: unknown) => void
  }
) {
  const provider = options.provider ?? e2b
  return withSandboxLock(lockKey(userId), async () => {
    const [row] = await db
      .select()
      .from(computers)
      .where(eq(computers.userId, userId))
    if (!row || row.sandboxId !== sandboxId) return false
    const paused = options.isPaused ? await options.isPaused(sandboxId) : true
    if (
      !isRetentionExpired(
        row,
        paused ? "paused" : "running",
        options.now ?? Date.now()
      )
    )
      return false
    try {
      if ((await options.confirmFree()) !== true) return false
    } catch (error) {
      options.report?.(error)
      return false
    }
    await provider.remove(sandboxId)
    await db
      .update(computers)
      .set({
        sandboxId: null,
        leaseBotId: null,
        leaseChatId: null,
        leaseRunKey: null,
        leaseExpiresAt: null,
        updatedAt: new Date(),
      })
      .where(
        and(eq(computers.userId, userId), eq(computers.sandboxId, sandboxId))
      )
    return true
  })
}

// The metering cron's retention step. `isFree` must read the plan from Clerk
// directly: it decides twice (a pre-filter, then again under the account lock
// right before the kill), and an error or a "no" keeps the computer.
export function createRetention(deps: {
  isFree: (userId: string) => Promise<boolean>
  isPaused: (sandboxId: string) => Promise<boolean>
  report: (error: unknown, id: string) => void
  provider?: ComputerProvider
}): Retention {
  return {
    rows: listComputerRetentionRows,
    tier: async (userId) => ((await deps.isFree(userId)) ? "free" : "paid"),
    expire: (row) =>
      expireAccountComputer(row.userId, row.sandboxId, {
        provider: deps.provider,
        isPaused: deps.isPaused,
        confirmFree: () => deps.isFree(row.userId),
        report: (error) => deps.report(error, row.userId),
      }),
  }
}
