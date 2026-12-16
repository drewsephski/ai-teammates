import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { auth, currentUser } from "@clerk/nextjs/server"
import { ArrowLeftIcon } from "lucide-react"

import { GiftAdmin } from "@/components/gift/gift-admin"
import { isAdminUser } from "@/lib/admin-policy"
import { giftRoleOptions, listGifts } from "@/services/gifts"

export const metadata: Metadata = {
  title: "Gifts",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
}

export default async function GiftAdminPage() {
  const session = await auth()
  if (!session.isAuthenticated)
    return session.redirectToSignIn({ returnBackUrl: "/admin/gifts" })
  if (!isAdminUser(await currentUser())) notFound()

  return (
    <main className="mx-auto min-h-svh w-full max-w-6xl px-5 py-8 sm:px-8 sm:py-12">
      <Link
        href="/workspace"
        className="inline-flex min-h-11 items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeftIcon className="size-4" aria-hidden="true" />
        Workspace
      </Link>
      <header className="mt-4 mb-8">
        <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">
          Gifts
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Give someone Krafty Pro with a personal note and starter bots.
        </p>
      </header>
      <GiftAdmin gifts={await listGifts()} roles={giftRoleOptions()} />
    </main>
  )
}
