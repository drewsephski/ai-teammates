"use client"

import Link from "next/link"
import {
  ArrowUpRight,
  Headphones,
  Mail,
  MapIcon,
  RotateCcw,
} from "lucide-react"

import { deal, email, trip } from "@/lib/gift-role-examples"
import { GiftDownloads } from "./gift-downloads"
import { GiftExamples } from "./gift-examples"
import { GiftLetter, GiftStage } from "./gift-stage"
import styles from "./gift-stage.module.css"

const crew = [
  { name: "Pip", avatar: "blob:cloud:4", icon: MapIcon, ...trip },
  { name: "Scout", avatar: "blob:blob:5", icon: Headphones, ...deal },
  { name: "Kit", avatar: "blob:pebble:3", icon: Mail, ...email },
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
          message="I wanted to give you a little time back. What would you like to hand off first?"
          senderName="Drew"
        >
          <GiftExamples examples={crew} />
          <p className={styles.disclaimer}>
            Sample tasks only. There’s nothing to claim.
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
