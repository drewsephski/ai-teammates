"use client"

import { Show } from "@clerk/nextjs"
import {
  CheckoutButton,
  SubscriptionDetailsButton,
  usePlans,
  useSubscription,
} from "@clerk/nextjs/experimental"
import Link from "next/link"
import {
  PlanCard,
  PricingGrid,
  actionClass,
} from "@/components/landing/pricing"
import { publicPlans } from "@/lib/marketing/site"

type SubscriptionItem = NonNullable<
  ReturnType<typeof useSubscription>["data"]
>["subscriptionItems"][number]

function subscriptionStatus(item: SubscriptionItem) {
  if (item.status === "upcoming") return "Upcoming"
  if (item.status === "past_due") return "Past due"
  if (item.canceledAt) return "Canceled"
  return item.isFreeTrial ? "Trial" : "Active"
}

// Keep the feature lists in Krafty. Clerk supplies the plan IDs, subscription
// state and checkout drawer, including switches back to the default plan.
function AccountPlans() {
  const plans = usePlans({ for: "user" })
  const subscription = useSubscription({ for: "user" })
  const items = subscription.data?.subscriptionItems ?? []
  const loading = plans.isLoading || subscription.isLoading
  function refresh() {
    void plans.revalidate()
    void subscription.revalidate()
  }

  return publicPlans.map((plan) => {
    const free = plan.name === "Free"
    // The development instance has its own paid plan and price.
    const target = plans.data?.find((item) =>
      free
        ? item.isDefault
        : !item.isDefault &&
          item.publiclyVisible &&
          item.features.some((feature) => feature.slug === "sandboxes")
    )
    const current = items.find(
      (item) => item.plan.id === target?.id && item.status !== "ended"
    )
    const implicitFree = free && !items.some((item) => item.status !== "ended")
    const status = current
      ? subscriptionStatus(current)
      : implicitFree
        ? "Active"
        : undefined

    if (loading)
      return (
        <PlanCard key={plan.name} plan={plan}>
          <p role="status" className="text-sm text-muted-foreground">
            Loading subscription…
          </p>
        </PlanCard>
      )

    if (plans.error || subscription.error || !target?.fee) {
      return (
        <PlanCard key={plan.name} plan={plan}>
          <p className="text-sm text-muted-foreground">
            Billing unavailable.{" "}
            <button type="button" className="underline" onClick={refresh}>
              Retry
            </button>
          </p>
        </PlanCard>
      )
    }

    const { fee } = target
    const trial =
      target.freeTrialEnabled &&
      target.freeTrialDays &&
      !current &&
      subscription.data?.eligibleForFreeTrial !== false
    return (
      <PlanCard
        key={plan.name}
        plan={plan}
        title={target.name}
        status={status}
        price={fee.currencySymbol + fee.amountFormatted.replace(/\.00$/, "")}
        summary={
          free
            ? plan.summary
            : trial
              ? `Start with a ${target.freeTrialDays}-day free trial. Cancel before it ends to avoid being charged.`
              : "Work with a larger team, group chats and more computer time."
        }
      >
        {status ? (
          free ? (
            <Link href="/workspace" className={actionClass(plan)}>
              Open workspace
            </Link>
          ) : (
            <SubscriptionDetailsButton
              for="user"
              onSubscriptionCancel={refresh}
            >
              <button type="button" className={actionClass(plan)}>
                Manage subscription
              </button>
            </SubscriptionDetailsButton>
          )
        ) : (
          <CheckoutButton
            for="user"
            planId={target.id}
            planPeriod="month"
            newSubscriptionRedirectUrl="/workspace"
            onSubscriptionComplete={refresh}
          >
            <button type="button" className={actionClass(plan)}>
              {free ? "Switch to Free" : `Choose ${target.name}`}
            </button>
          </CheckoutButton>
        )}
      </PlanCard>
    )
  })
}

export function AccountPricing() {
  return (
    <PricingGrid>
      <Show when="signed-in">
        <AccountPlans />
      </Show>
    </PricingGrid>
  )
}
