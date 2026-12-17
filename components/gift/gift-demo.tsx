"use client"

import Link from "next/link"
import { motion, useReducedMotion } from "motion/react"

import landing from "@/components/landing/bot/bot-landing.module.css"
import { Characters, enter, focusHeading, GiftStage } from "./gift-stage"
import styles from "./gift.module.css"

const bots = [
  { avatar: "blob:cloud:4" },
  { avatar: "blob:blob:5" },
  { avatar: "blob:pebble:3" },
]

export function GiftDemo() {
  const reduce = !!useReducedMotion()

  return (
    <GiftStage recipientName="you" senderName="Drew" demo>
      {(rewrap) => (
        <motion.section
          key="demo"
          className={styles.open}
          aria-labelledby="gift-title"
          exit={{ opacity: 0 }}
          transition={{ duration: reduce ? 0 : 0.2 }}
        >
          <motion.div {...enter(reduce, 0)}>
            <Characters bots={bots} />
          </motion.div>
          <motion.h1
            id="gift-title"
            className={styles.title}
            tabIndex={-1}
            ref={focusHeading}
            {...enter(reduce, 1)}
          >
            Meet your crew.
          </motion.h1>
          <motion.figure className={styles.note} {...enter(reduce, 2)}>
            <blockquote>
              Next time the group chat can’t decide where to eat, let these
              three find a spot, check the menu, and plan the night. Glad you’re
              here!
            </blockquote>
            <figcaption>Drew</figcaption>
          </motion.figure>
          <motion.div className={styles.claim} {...enter(reduce, 3)}>
            <p className={styles.fine}>
              This is a demo gift. There’s nothing to claim.
            </p>
            <button
              type="button"
              className={`${landing.button} ${styles.wide}`}
              onClick={rewrap}
            >
              Wrap it back up
            </button>
            <Link className={styles.switchAccount} href="/" prefetch={false}>
              Explore Krafty
            </Link>
          </motion.div>
        </motion.section>
      )}
    </GiftStage>
  )
}
