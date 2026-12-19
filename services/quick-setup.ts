import { createClerkClient } from "@clerk/backend"
import * as Sentry from "@sentry/node"
import { count, eq } from "drizzle-orm"
import { z } from "zod"

import { db } from "@/db"
import { routines } from "@/db/schema"
import { setupAppConnections, toolkitAuth } from "@/lib/app-catalog"
import { httpsLogo } from "@/lib/app-catalog-policy"
import { FREE_BOT_LIMIT_ERROR, planLimits } from "@/lib/billing-policy"
import { connectorSlots, toolkitSlugSchema } from "@/lib/composio"
import {
  countActiveMemories,
  embedText,
  getValidMemory,
  isMemoryOn,
  writeMemory,
} from "@/lib/memory"
import { FREE_MEMORY_LIMIT } from "@/lib/memory-policy"
import {
  answersSchema,
  setupBot,
  setupMemory,
  setupSchedule,
  type SetupApp,
  type SetupContext,
  type SetupAnswers,
} from "@/lib/quick-setup"
import { quickSetupSchema, type QuickSetupInput } from "@/lib/quick-setup-input"
import { setupOpening } from "@/lib/quick-setup-opening"
import { ROUTINE_LIMITS } from "@/lib/routine-policy"
import { createRoutine } from "@/lib/routines"
import { provisionTeammate } from "@/lib/teammates"
import { teamOperationId } from "@/lib/team-policy"
import { getAccountPlan } from "@/lib/usage"
import { hasBotAccess, type Caller } from "@/services/caller"
import { listConnectorApps } from "@/services/connectors"

const clerk = createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY })

async function readProfile(userId: string) {
  const { privateMetadata } = await clerk.users.getUser(userId)
  return answersSchema.safeParse(privateMetadata.quickSetup).data
}
async function saveProfile(userId: string, answers: SetupAnswers) {
  await clerk.users.updateUserMetadata(userId, {
    privateMetadata: { quickSetup: answers },
  })
}

export async function getQuickSetup(userId: string): Promise<SetupContext> {
  const [answers, plan, [usage], slots] = await Promise.all([
    readProfile(userId).catch((error) => {
      Sentry.captureException(error)
      return undefined
    }),
    getAccountPlan(userId),
    db
      .select({ total: count() })
      .from(routines)
      .where(eq(routines.userId, userId)),
    process.env.COMPOSIO_API_KEY
      ? connectorSlots(userId).catch((error) => {
          Sentry.captureException(error)
          return null
        })
      : null,
  ])
  return {
    answers,
    tier: plan.tier,
    routineAvailable: usage.total < ROUTINE_LIMITS[plan.tier],
    active: [...new Set(slots?.filter((a) => a.active).map((a) => a.toolkit))],
    occupied: [...new Set(slots?.map((a) => a.toolkit))],
    unavailable: !slots,
  }
}

export const setupCatalogSchema = z.union([
  z.object({ slugs: z.array(toolkitSlugSchema).max(20) }),
  z.object({
    search: z.string().max(100),
    cursor: z.string().max(1000).optional(),
  }),
])
export type CatalogQuery = z.infer<typeof setupCatalogSchema>
export type CatalogPage = { apps: SetupApp[]; cursor?: string }

export async function setupCatalog(
  userId: string,
  input: CatalogQuery
): Promise<CatalogPage> {
  const query = setupCatalogSchema.parse(input)
  if (!process.env.COMPOSIO_API_KEY) return { apps: [] }
  if ("slugs" in query) {
    const metadata = await toolkitAuth(query.slugs)
    return {
      apps: query.slugs.flatMap((slug) => {
        const app = metadata.get(slug)
        return app?.name
          ? [
              {
                slug,
                name: app.name,
                noAuth: !!app.noAuth,
                logo: httpsLogo(app.logo) ?? undefined,
              },
            ]
          : []
      }),
    }
  }
  const { apps, cursor } = await listConnectorApps(userId, {
    ...query,
    connected: false,
  })
  const metadata = await toolkitAuth(apps.map((a) => a.slug)).catch((error) => {
    Sentry.captureException(error)
    return undefined
  })
  return {
    cursor: cursor ?? undefined,
    apps: apps.map(({ slug, name, logo, noAuth }) => ({
      slug,
      name,
      noAuth,
      logo: httpsLogo(logo) ?? undefined,
      category: metadata?.get(slug)?.category,
    })),
  }
}

async function remember(
  userId: string,
  botId: string,
  answers: SetupAnswers,
  embed: typeof embedText
) {
  const id = teamOperationId(userId, "setup-memory", botId)
  if ((await getValidMemory(userId, id)) || !(await isMemoryOn(userId))) return
  if (
    (await getAccountPlan(userId)).tier === "free" &&
    (await countActiveMemories(userId)) >= FREE_MEMORY_LIMIT
  )
    return
  await writeMemory(
    {
      id,
      userId,
      botId,
      content: setupMemory(answers),
      kind: "preference",
      importance: 9,
      confidence: 1,
      pinned: true,
      actor: "user",
      source: "user_edit",
    },
    embed
  )
}

export type SetupResult =
  | { ok: false; reason: "bots" | "usage" | "plan" }
  | { ok: true; chatId: string; warnings: string[] }

export async function completeQuickSetup(
  caller: Caller,
  input: QuickSetupInput,
  steps: {
    saveProfile: typeof saveProfile
    embedText: typeof embedText
    connections?: typeof setupAppConnections
  } = { saveProfile, embedText }
): Promise<SetupResult> {
  const { userId } = caller
  const { answers, bot, requestId, timezone } = quickSetupSchema.parse(input)
  if (!(await hasBotAccess(caller))) return { ok: false, reason: "plan" }
  const operation = teamOperationId(userId, "quick-setup", requestId)
  const ids = {
    botId: `bot_quick_${operation}`,
    chatId: `chat_quick_${operation}`,
  }
  const warnings: string[] = []
  const cards = await (steps.connections ?? setupAppConnections)(
    userId,
    answers.apps.map((app) => app.slug)
  ).catch((error) => {
    Sentry.captureException(error, { tags: { surface: "quick-setup" } })
    warnings.push(
      "Couldn't check app connections. Ask your bot to connect them in chat."
    )
    return []
  })
  let created
  try {
    created = await provisionTeammate(
      userId,
      { ...bot, avatar: setupBot(answers).avatar },
      ids,
      {
        computer: false,
        opening: setupOpening({ ...bot, id: ids.botId }, cards),
      }
    )
  } catch (error) {
    if (error instanceof Error) {
      if (
        error.message === FREE_BOT_LIMIT_ERROR ||
        error.message ===
          `Your team can have up to ${planLimits.paid.bots} bots.`
      )
        return { ok: false, reason: "bots" }
      if (error.message === "Usage limit reached")
        return { ok: false, reason: "usage" }
    }
    throw error
  }

  // A saved bot is usable even if an optional provider is unavailable.
  async function optional(label: string, work: () => Promise<void>) {
    try {
      await work()
    } catch (error) {
      Sentry.captureException(error, { tags: { surface: "quick-setup" } })
      warnings.push(label)
    }
  }
  const schedule = setupSchedule(answers.frequency)
  const { chatId, bot: saved } = created
  await Promise.all([
    optional("Couldn't save your setup answers.", () =>
      steps.saveProfile(userId, answers)
    ),
    optional("Couldn't save preferences to memory.", () =>
      remember(userId, saved.id, answers, steps.embedText)
    ),
    schedule &&
      optional(
        "Couldn't schedule the routine. Check your limits in Activity.",
        async () => {
          await createRoutine(
            userId,
            {
              requestId: `quick_${operation}`,
              botId: saved.id,
              title: saved.name,
              prompt: `Run my usual task now: ${saved.job}. Follow your instructions and report the result here.`,
              schedule,
              timezone,
            },
            { chatId }
          )
          Sentry.logger.info("routine_created", { "bot.id": saved.id })
        }
      ),
  ])
  Sentry.logger.info("setup_completed", { "bot.id": saved.id })
  return { ok: true, chatId, warnings }
}
