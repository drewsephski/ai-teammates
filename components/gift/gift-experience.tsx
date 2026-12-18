"use client"

import { SignOutButton } from "@clerk/nextjs"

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
  opened: boolean
}) {
  return (
    <GiftContent
      {...props}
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
