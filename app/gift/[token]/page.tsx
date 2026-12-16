import type { Metadata } from "next"
import { headers } from "next/headers"
import { auth, currentUser } from "@clerk/nextjs/server"

import { GiftExperience } from "@/components/gift/gift-experience"
import giftStyles from "@/components/gift/gift.module.css"
import styles from "@/components/landing/bot/bot-landing.module.css"
import { detectMobilePlatform } from "@/lib/app-download"
import { brandName } from "@/lib/marketing/site"
import { previewGift } from "@/services/gifts"

// The link is the gift: avoid indexing it or sending it as a referrer.
export const metadata: Metadata = {
  title: "A gift for you",
  description: `Someone gave you ${brandName}.`,
  robots: { index: false, follow: false },
  referrer: "no-referrer",
}

export default async function GiftPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>
  searchParams: Promise<{ opened?: string }>
}) {
  const [{ token }, { opened }, { userId }, requestHeaders] = await Promise.all(
    [params, searchParams, auth(), headers()]
  )
  const preview = await previewGift(token, userId)
  const user =
    userId && preview.state !== "invalid" ? await currentUser() : null

  return (
    <div className={`${styles.landing} ${giftStyles.page}`}>
      <GiftExperience
        token={token}
        preview={preview}
        account={
          userId
            ? {
                email: user?.primaryEmailAddress?.emailAddress ?? null,
              }
            : null
        }
        device={detectMobilePlatform(requestHeaders.get("user-agent"))}
        // Back from sign-in: the box was already opened
        opened={opened === "1"}
      />
    </div>
  )
}
