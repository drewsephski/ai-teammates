"use client"

import { SignOutButton } from "@clerk/nextjs"
import { useSearchParams } from "next/navigation"
import { useState } from "react"

import { claimGift } from "@/actions/gifts"
import type { MobilePlatform } from "@/lib/app-download"
import type { GiftPreview } from "@/services/gifts"
import { GiftContent } from "./gift-content"
import styles from "./gift.module.css"

export function GiftExperience({
  account,
  token,
  ...props
}: {
  token: string
  preview: GiftPreview
  account: { email: string | null } | null
  device: MobilePlatform | null
}) {
  // Back can reuse the original server response. Read the current URL on
  // mount, then let GiftStage animate the first unwrap without interruption.
  const search = useSearchParams()
  const [opened] = useState(search.get("opened") === "1")
  return (
    <GiftContent
      {...props}
      opened={opened}
      token={token}
      account={
        account && {
          email: account.email,
          claim: (choice) => claimGift(token, choice),
          switchAccount: (
            <SignOutButton redirectUrl={`/gift/${token}?opened=1`}>
              <button type="button" className={styles.switchAccount}>
                Use a different account
              </button>
            </SignOutButton>
          ),
        }
      }
    />
  )
}
