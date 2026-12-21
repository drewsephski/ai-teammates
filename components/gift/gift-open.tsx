"use client"

import { useRouter } from "next/navigation"
import { startTransition, useEffect, useState } from "react"

import { BotMark } from "@/components/landing/bot/bot-mark"
import styles from "./gift.module.css"

// The QR/NFC signature never goes in a request URL, even on the auth round trip.
export function GiftOpen({ id }: { id: string }) {
  const router = useRouter()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    async function open() {
      const signature = window.location.hash.slice(1)
      if (!/^[\w-]{22}$/.test(signature)) return setFailed(true)
      try {
        const response = await fetch(`/gift/${id}/open`, {
          method: "POST",
          headers: { "X-Krafty-Gift": "open" },
          body: signature,
          signal: controller.signal,
        })
        if (controller.signal.aborted) return
        if (!response.ok) return setFailed(true)
        window.history.replaceState(null, "", window.location.pathname)
        // Re-read the HttpOnly cookie without unloading Clerk mid-startup.
        // A valid cookie replaces this component with GiftExperience. Only
        // show the fallback if the browser blocked the cookie and we remain.
        startTransition(() => {
          router.refresh()
          setFailed(true)
        })
      } catch {
        if (!controller.signal.aborted) setFailed(true)
      }
    }
    void open()
    return () => controller.abort()
  }, [id, router])
  return (
    <main className={styles.stage}>
      <div className={styles.opening}>
        <BotMark
          className={styles.noticeMark}
          shape="blob"
          color={failed ? "#a5a5a5" : "#fff3df"}
          state={failed ? "idle" : "thinking"}
        />
        <p role="status" className={styles.lede}>
          {failed
            ? "Couldn't open this gift. Scan the full code again in a browser that allows cookies."
            : "Opening your gift…"}
        </p>
      </div>
    </main>
  )
}
