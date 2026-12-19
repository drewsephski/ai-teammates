import { CheckIcon } from "lucide-react"
import Link from "next/link"
import { buttonVariants } from "@/components/ui/button"
import { publicPlans } from "@/lib/marketing/site"

type Plan = (typeof publicPlans)[number]

export function PricingGrid({ children }: { children: React.ReactNode }) {
  return <div className="grid gap-5 sm:grid-cols-2">{children}</div>
}

export function PlanCard({
  plan,
  status,
  title,
  summary = plan.summary,
  price = `$${plan.price}`,
  children,
}: {
  plan: Plan
  title?: string
  price?: string
  summary?: string
  status?: string
  children?: React.ReactNode
}) {
  return (
    <article className="flex flex-col overflow-hidden rounded-2xl bg-card text-card-foreground ring-1 ring-border">
      <header className="flex flex-col gap-3 border-b bg-muted/70 p-6">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-3xl font-medium tracking-tight">
            {title ?? (plan.name === "Pro" ? "Krafty Pro" : plan.name)}
          </h3>
          {status && (
            <span className="rounded-full bg-foreground/15 px-2.5 py-1 text-xs">
              {status}
            </span>
          )}
        </div>
        <p className="min-h-10 text-sm leading-5 text-muted-foreground">
          {summary}
        </p>
        <p className="text-2xl font-medium">
          {price}
          {plan.period && (
            <span className="text-sm font-normal"> / {plan.period}</span>
          )}
        </p>
      </header>
      <ul className="flex flex-1 flex-col gap-3.5 p-6 text-sm">
        {plan.features.map((feature) => (
          <li key={feature} className="flex items-start gap-2.5">
            <CheckIcon
              className="mt-0.5 size-4 shrink-0 text-muted-foreground"
              aria-hidden
            />
            {feature}
          </li>
        ))}
      </ul>
      {children && <div className="px-6 pb-6">{children}</div>}
    </article>
  )
}

export function actionClass(plan: Plan) {
  return buttonVariants({
    variant: plan.name === "Free" ? "secondary" : "default",
    className: "w-full min-h-11",
  })
}

export function LandingPricing() {
  return (
    <PricingGrid>
      {publicPlans.map((plan) => (
        <PlanCard key={plan.name} plan={plan}>
          <Link
            className={actionClass(plan)}
            href={
              plan.name === "Free"
                ? "/sign-up?redirect_url=%2Fworkspace"
                : "/sign-up?redirect_url=%2Fpricing"
            }
          >
            {plan.name === "Free" ? "Get started free" : "Try Pro free"}
          </Link>
        </PlanCard>
      ))}
    </PricingGrid>
  )
}
