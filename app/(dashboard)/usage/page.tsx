import Link from "next/link"
import { auth, currentUser } from "@clerk/nextjs/server"
import { formatDistanceToNowStrict } from "date-fns"

import { buttonVariants } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Progress } from "@/components/ui/progress"
import { AppPageHeader } from "@/components/app-page-header"
import { formatClock } from "@/components/computer-status"
import {
  freeComputerMinutes,
  freePlanIncludes,
  proTrial,
} from "@/lib/marketing/site"
import { getChatGPTStatus } from "@/services/chatgpt"
import { getUsage } from "@/lib/usage"
import { periodEndLabel } from "@/lib/usage-notice"
import { ChatGPTPlanCard } from "@/components/chatgpt-plan-card"
import { recordAIConsent } from "@/actions/ai-consent"
import { AnthropicPermission } from "@/components/anthropic-permission"
import { allowsAnthropic, consentVersionOf } from "@/lib/ai-consent"
import { chatGPTAuthMessage } from "@/components/chatgpt-auth-option"

const hours = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 })

function UsageMeter({
  title,
  description,
  used,
  limit,
  detail,
}: {
  title: string
  description: string
  used: number
  limit: number
  detail?: string
}) {
  const percent = Math.min(100, Math.round((used / limit) * 100))

  return (
    <Card className="rounded-2xl bg-muted/50 py-6 ring-0 [--card-spacing:1.5rem]">
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 pt-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
          <span className="font-medium">{percent}% used</span>
          {detail && (
            <span className="text-muted-foreground tabular-nums">{detail}</span>
          )}
        </div>
        <Progress value={percent} aria-label={title} />
      </CardContent>
    </Card>
  )
}

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ chatgpt?: string; view?: string }>
}) {
  const { userId } = await auth.protect()

  const [usage, params, user, chatGPT] = await Promise.all([
    // Fresh from Clerk: this is where people look right after upgrading
    getUsage(userId, { fresh: true }),
    searchParams,
    currentUser().catch(() => null),
    getChatGPTStatus(userId),
  ])

  // Keep the companion app's browser flow focused on the signed-in
  // account, even when its session differs from the one in the app.
  if (params.view === "chatgpt") {
    return (
      <section className="mx-auto flex max-w-xl flex-col gap-5 px-5 py-8">
        <h1 className="text-xl font-medium">Connect ChatGPT to Krafty</h1>
        {user?.id === userId && user.primaryEmailAddress ? (
          <>
            <p className="text-sm wrap-anywhere">
              You’re signed in as {user.primaryEmailAddress.emailAddress}. Check
              that this matches your account in the Krafty app before
              connecting.
            </p>
            <ChatGPTPlanCard status={chatGPT} returned={false} />
          </>
        ) : (
          <p role="alert">
            Couldn’t verify your Krafty email. Refresh to try again.
          </p>
        )}
      </section>
    )
  }

  const { period, used, limits } = usage
  const authMessage = chatGPTAuthMessage(params.chatgpt)

  return (
    <section>
      <AppPageHeader title="Usage" />
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-10 px-5 py-8 sm:px-8 sm:py-12">
        <div className="flex flex-col gap-3">
          <h1 className="text-3xl font-medium tracking-tight sm:text-4xl">
            Usage
          </h1>
          <p className="text-sm text-muted-foreground sm:text-base">
            {usage.tier === "free" &&
              `Your free plan includes ${freePlanIncludes}. `}
            {usage.gift && (
              <>
                Gifted Pro ends on{" "}
                <time dateTime={usage.gift.endsAt.toISOString()}>
                  {usage.gift.endsAt.toLocaleDateString("en-US", {
                    month: "long",
                    day: "numeric",
                    year: "numeric",
                    timeZone: "UTC",
                  })}
                </time>{" "}
                UTC. No automatic renewal.{" "}
              </>
            )}
            {period.end &&
              period.end.getTime() !== usage.gift?.endsAt.getTime() && (
                <>
                  Resets in {formatDistanceToNowStrict(period.end)}, on{" "}
                  <time dateTime={period.end.toISOString()}>
                    {periodEndLabel(usage)}
                  </time>
                  .
                </>
              )}
          </p>
        </div>
        <div className="flex flex-col gap-5">
          {authMessage && (
            <p
              role="alert"
              className="rounded-xl border border-destructive/30 p-4 text-sm"
            >
              {authMessage}
            </p>
          )}
          <UsageMeter
            title="AI usage"
            description="Krafty-funded model replies and web searches. ChatGPT subscription-backed model usage is excluded."
            used={used.ai}
            limit={limits.ai}
          />
          {limits.sandbox > 0 &&
            (usage.tier === "free" ? (
              <UsageMeter
                title="Computer time"
                description="Time your computer was running this month."
                used={used.sandbox}
                limit={limits.sandbox}
                detail={`${formatClock(used.sandbox)} of ${freeComputerMinutes} minutes`}
              />
            ) : (
              <UsageMeter
                title="Computer hours"
                description="Time your computer was running this billing period."
                used={used.sandbox}
                limit={limits.sandbox}
                detail={`${hours.format(used.sandbox / 3600)} of ${hours.format(limits.sandbox / 3600)} hours`}
              />
            ))}
        </div>
        {usage.tier === "free" && !params.chatgpt && (
          <Link
            href="/pricing"
            className={buttonVariants({ className: "self-start" })}
          >
            Start your {proTrial}
          </Link>
        )}
        <AnthropicPermission
          saveAction={recordAIConsent}
          allowed={
            user?.id === userId
              ? allowsAnthropic(consentVersionOf(user.privateMetadata))
              : null
          }
        />
        <ChatGPTPlanCard
          status={chatGPT}
          returned={params.chatgpt === "connected"}
        />
      </div>
    </section>
  )
}
