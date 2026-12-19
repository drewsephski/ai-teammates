import { auth } from "@clerk/nextjs/server"
import { AccountPricing } from "@/components/account-pricing"
import { AppPageHeader } from "@/components/app-page-header"

export default async function Page() {
  await auth.protect()

  return (
    <section>
      <AppPageHeader title="Plans & billing" />
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-10 px-5 py-8 sm:px-8 sm:py-12">
        <h1 className="text-3xl font-medium tracking-tight sm:text-4xl">
          Pricing
        </h1>
        {/* Checkout happens in Clerk's drawer, then lands back in the app */}
        <AccountPricing />
      </div>
    </section>
  )
}
