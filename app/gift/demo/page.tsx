import type { Metadata } from "next"

import { GiftDemo } from "@/components/gift/gift-demo"
import giftStyles from "@/components/gift/gift.module.css"
import styles from "@/components/landing/bot/bot-landing.module.css"

export const metadata: Metadata = {
  title: "Unwrap a Krafty demo gift",
  description: "Open a sample Krafty gift as many times as you like.",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
}

// Keep the demo separate from the signed gift route, even for signed-in visitors.
export default function GiftDemoPage() {
  return (
    <div className={`${styles.landing} ${giftStyles.page}`}>
      <GiftDemo />
    </div>
  )
}
