import { createClerkClient } from "@clerk/backend"
import * as Sentry from "@sentry/node"
import {
  and,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  lt,
  lte,
  sql,
} from "drizzle-orm"

import { db } from "@/db"
import {
  accountPlans,
  gifts,
  usageEntries,
  usageHolds,
  type NewUsageEntry,
  type UsageKind,
} from "@/db/schema"
import { accountPlan } from "@/lib/billing-policy"
import { withGift, type ActiveGift } from "@/lib/gift-policy"
import { resolvePlan, type AccountPlan } from "@/lib/plan-cache"

// Not @clerk/nextjs: the Trigger.dev tasks meter usage too, outside Next.js
const clerk = createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY })

async function readClerkPlan(userId: string): Promise<AccountPlan> {
  try {
    const subscription = await clerk.billing.getUserBillingSubscription(userId)
    return accountPlan(subscription.subscriptionItems)
  } catch (error) {
    // Clerk may not have created the default free subscription yet. Other
    // provider failures must not silently downgrade a paid user's allowance.
    if (
      error &&
      typeof error === "object" &&
      "status" in error &&
      error.status === 404
    )
      return accountPlan([])
    throw error
  }
}

// The claimed gift running now, if any (lib/gift-policy.ts). Read from the
// database on every plan read, so a claim or a revocation counts at once and a
// Clerk outage can't take a gifted plan away.
async function activeGift(userId: string, now: number) {
  const at = new Date(now)
  const [gift] = await db
    .select({
      id: gifts.id,
      senderName: gifts.senderName,
      claimedAt: gifts.claimedAt,
      endsAt: gifts.endsAt,
      aiAllowance: gifts.aiAllowance,
      sandboxAllowance: gifts.sandboxAllowance,
    })
    .from(gifts)
    .where(
      and(
        eq(gifts.claimedBy, userId),
        isNull(gifts.revokedAt),
        lte(gifts.claimedAt, at),
        gt(gifts.endsAt, at)
      )
    )
    .orderBy(desc(gifts.endsAt))
    .limit(1)
  return (gift ?? null) as ActiveGift | null
}

// One turn asks for the plan many times; share a read for a few seconds
const recent = new Map<string, { at: number; plan: Promise<AccountPlan> }>()
const MEMO_MS = 10_000

// Drop the shared read, after something that changes the plan (a gift claim)
export function forgetAccountPlan(userId: string) {
  recent.delete(userId)
}

// Cached in account_plans (see lib/plan-cache.ts). `fresh` skips the cache,
// for pages where the person may have just upgraded. A claimed gift is added
// on top (withGift): Clerk's paid plan wins, otherwise the gift gives Pro.
export async function getAccountPlan(
  userId: string,
  options: { fresh?: boolean } = {}
): Promise<AccountPlan> {
  const now = Date.now()
  // Only memoize Clerk. Other Railway replicas and Trigger.dev cannot
  // invalidate a process-local gift when a card is claimed or revoked.
  const base = await sharedClerkPlan(userId, now, options).catch(
    async (error) => {
      const at = Date.now()
      const gift = await activeGift(userId, at)
      if (gift) return withGift(accountPlan([], at), gift, at)
      throw error
    }
  )
  if (base.tier === "paid") return base
  const at = Date.now()
  return withGift(base, await activeGift(userId, at), at)
}

async function sharedClerkPlan(
  userId: string,
  now: number,
  options: { fresh?: boolean }
) {
  const hit = recent.get(userId)
  if (!options.fresh && hit && now >= hit.at && now - hit.at < MEMO_MS) {
    const cached = await hit.plan
    if (!cached.period.end || cached.period.end.getTime() > now) return cached
  }
  const plan = clerkPlan(userId, now, options)
  recent.set(userId, { at: now, plan })
  plan.catch(() => {
    if (recent.get(userId)?.plan === plan) recent.delete(userId)
  })
  if (recent.size > 5_000) recent.delete(recent.keys().next().value!)
  return plan
}

async function clerkPlan(
  userId: string,
  now: number,
  options: { fresh?: boolean }
) {
  const [cached] = options.fresh
    ? []
    : await db
        .select()
        .from(accountPlans)
        .where(eq(accountPlans.userId, userId))
  return resolvePlan({
    cached,
    now,
    fetch: () => readClerkPlan(userId),
    save: async (row) => {
      await db
        .insert(accountPlans)
        .values({ userId, ...row })
        .onConflictDoUpdate({ target: accountPlans.userId, set: row })
    },
    onStale: (error) =>
      Sentry.logger.warn("Clerk billing unavailable; using cached plan", {
        "user.id": userId,
        "error.type": error instanceof Error ? error.name : "UnknownError",
      }),
  })
}

// Whether the account is on the free plan right now, asked of Clerk directly.
// For irreversible decisions (deleting a free computer): a cached plan can be
// served stale for hours during an outage, after someone upgraded. A failed
// lookup throws and never falls back to the cache, so callers skip the account.
export async function isFreePlanVerified(
  userId: string,
  getPlan: typeof getAccountPlan = getAccountPlan
) {
  return (await getPlan(userId, { fresh: true })).tier === "free"
}

// Usage counts from the start of the plan's period: the billing period on
// Pro, the calendar month on free (lib/billing-policy.ts), so deleting bots or
// reconnecting apps can't reset an allowance. AI spend that running turns hold
// but haven't written yet counts too.
export async function getUsage(
  userId: string,
  options: { fresh?: boolean } = {}
) {
  const plan = await getAccountPlan(userId, options)
  const { period, limits } = plan

  // Read both sides of a settlement in one Postgres snapshot. With two
  // independent reads a hold could disappear before we saw its ledger entry.
  const rows = await db
    .select({
      kind: usageEntries.kind,
      amount: sql`sum(${usageEntries.amount})`.mapWith(Number),
    })
    .from(usageEntries)
    .where(
      and(
        eq(usageEntries.userId, userId),
        period.start ? gte(usageEntries.createdAt, period.start) : undefined
      )
    )
    .groupBy(usageEntries.kind)
    .unionAll(
      db
        .select({
          kind: sql<UsageKind>`'ai'`,
          amount: sql`coalesce(sum(${usageHolds.amount}), 0)`.mapWith(Number),
        })
        .from(usageHolds)
        .where(
          and(
            eq(usageHolds.userId, userId),
            sql`not exists (select 1 from ${usageEntries} where ${usageEntries.idempotencyKey} = ${usageHolds.idempotencyKey})`
          )
        )
    )

  const used: Record<UsageKind, number> = { ai: 0, sandbox: 0 }
  for (const row of rows) used[row.kind] += row.amount

  return {
    ...plan,
    used,
    remaining: {
      ai: Math.max(0, limits.ai - used.ai),
      sandbox: Math.max(0, limits.sandbox - used.sandbox),
    },
  }
}

export type Usage = NonNullable<Awaited<ReturnType<typeof getUsage>>>

// Adds to the ledger. An entry whose key is already there is left out.
// A hold under the same key is released in the same transaction.
export async function recordUsage(entries: NewUsageEntry[]) {
  if (entries.length === 0) return

  // A modifying CTE executes exactly once in the same atomic statement.
  // Release by requested key even on a retry that inserted no new rows.
  const booked = db
    .$with("booked")
    .as(
      db
        .insert(usageEntries)
        .values(entries)
        .onConflictDoNothing({ target: usageEntries.idempotencyKey })
        .returning({ key: usageEntries.idempotencyKey })
    )
  await db
    .with(booked)
    .delete(usageHolds)
    .where(
      inArray(
        usageHolds.idempotencyKey,
        entries.map((entry) => entry.idempotencyKey)
      )
    )
}

// What a running turn has spent so far, under the key its ledger entry will
// use. Only ever raised, so a late write can't shrink a hold.
export async function holdUsage(userId: string, key: string, amount: number) {
  if (amount <= 0) return
  await db
    .insert(usageHolds)
    .values({ idempotencyKey: key, userId, amount })
    .onConflictDoUpdate({
      target: usageHolds.idempotencyKey,
      set: {
        amount: sql`greatest(${usageHolds.amount}, excluded.amount)`,
        updatedAt: new Date(),
      },
    })
}

// A turn that died before onTurnComplete still spent its hold. Book holds
// untouched for longer than any turn can run (maxDuration is an hour).
export async function settleAbandonedHolds(olderThanMs = 2 * 3_600_000) {
  const cutoff = new Date(Date.now() - olderThanMs)
  const stale = await db
    .select()
    .from(usageHolds)
    .where(lt(usageHolds.updatedAt, cutoff))
    .limit(500)
  if (!stale.length) return 0
  await recordUsage(
    stale.map((hold) => ({
      userId: hold.userId,
      kind: "ai" as const,
      amount: hold.amount,
      idempotencyKey: hold.idempotencyKey,
    }))
  )
  return stale.length
}
