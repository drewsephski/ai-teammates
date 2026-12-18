"use client"

import Link from "next/link"
import { ArrowUpRight, RotateCcw } from "lucide-react"

import { GiftDownloads } from "./gift-downloads"
import { GiftLetter, GiftStage } from "./gift-stage"
import styles from "./gift-stage.module.css"

const crew = [
  { avatar: "blob:cloud:4" },
  { avatar: "blob:blob:5" },
  { avatar: "blob:pebble:3" },
]

export function GiftDemo() {
  return (
    <GiftStage recipientName="you" senderName="Drew" demo>
      {(rewrap) => (
        <GiftLetter
          bots={crew}
          title={
            <>
              Meet your <em>crew.</em>
            </>
          }
          message="Next time the group chat can’t decide where to eat, let these three find a spot, check the menu, and plan the night. Glad you’re here!"
          senderName="Drew"
        >
          <p className={styles.disclaimer}>
            This is a demo gift. There’s nothing to claim.
          </p>
          <GiftDownloads />
          <div className={styles.links}>
            <button type="button" onClick={rewrap}>
              <RotateCcw size={15} aria-hidden="true" /> Wrap it back up
            </button>
            <Link href="/" prefetch={false}>
              Explore Krafty <ArrowUpRight size={16} aria-hidden="true" />
            </Link>
          </div>
        </GiftLetter>
      )}
    </GiftStage>
  )
}
