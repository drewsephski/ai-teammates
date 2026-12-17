import { useState, type ReactElement } from "react"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"

import { BotMark } from "@/components/landing/bot/bot-mark"
import landing from "@/components/landing/bot/bot-landing.module.css"
import { parseBotAvatar } from "@/lib/bot-avatar"
import styles from "./gift.module.css"

const ease = [0.2, 0.7, 0.2, 1] as const

export function focusHeading(heading: HTMLHeadingElement | null) {
  heading?.focus()
}

export function GiftStage({
  recipientName,
  senderName,
  opened = false,
  demo = false,
  children,
}: {
  recipientName: string
  senderName: string
  opened?: boolean
  demo?: boolean
  children: (rewrap: () => void) => ReactElement
}) {
  const reduce = useReducedMotion()
  const [stage, setStage] = useState<
    "wrapped" | "unwrapping" | "open" | "replay"
  >(opened ? "open" : "wrapped")
  function unwrap() {
    if (stage !== "wrapped" && stage !== "replay") return
    if (reduce) return setStage("open")
    setStage("unwrapping")
  }

  return (
    <main className={styles.stage}>
      <div className={styles.glow} aria-hidden="true" />
      <AnimatePresence mode="wait" initial={false}>
        {stage !== "open" ? (
          <motion.section
            key="wrapped"
            className={styles.wrapped}
            exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.94 }}
            transition={{ duration: reduce ? 0 : 0.25, ease }}
            aria-labelledby="gift-for"
          >
            <span className={styles.wordmark}>
              Krafty{demo && " · Gift demo"}
            </span>
            <h1
              id="gift-for"
              className={styles.title}
              tabIndex={-1}
              ref={stage === "replay" ? focusHeading : undefined}
            >
              A gift for {recipientName}
            </h1>
            <GiftBox
              unwrapping={stage === "unwrapping"}
              reduce={!!reduce}
              onOpen={unwrap}
              onUnwrapped={() => setStage("open")}
            />
            <p className={styles.from}>From {senderName}</p>
            <button
              type="button"
              className={landing.button}
              onClick={unwrap}
              disabled={stage === "unwrapping"}
            >
              Unwrap your gift
            </button>
          </motion.section>
        ) : (
          children(() => setStage("replay"))
        )}
      </AnimatePresence>
    </main>
  )
}

function GiftBox({
  unwrapping,
  reduce,
  onOpen,
  onUnwrapped,
}: {
  unwrapping: boolean
  reduce: boolean
  onOpen: () => void
  onUnwrapped: () => void
}) {
  const spring = { duration: 0.45, ease }
  return (
    <motion.button
      type="button"
      className={styles.box}
      onClick={onOpen}
      aria-hidden="true"
      tabIndex={-1}
      disabled={unwrapping}
      whileHover={reduce || unwrapping ? undefined : { scale: 1.03 }}
      whileTap={reduce || unwrapping ? undefined : { scale: 0.97 }}
    >
      <span className={styles.base} />
      <motion.span
        className={styles.lid}
        animate={
          unwrapping ? { y: -64, rotate: -10, opacity: 0 } : { y: 0, rotate: 0 }
        }
        transition={{ ...spring, delay: unwrapping ? 0.3 : 0 }}
      />
      <motion.span
        className={styles.ribbonDown}
        animate={unwrapping ? { scaleY: 0, opacity: 0 } : { scaleY: 1 }}
        transition={spring}
      />
      <motion.span
        className={styles.ribbonAcross}
        animate={
          unwrapping
            ? { scaleX: 0, opacity: 0, y: -64 }
            : { scaleX: 1, opacity: 1, y: 0 }
        }
        transition={{ ...spring, delay: unwrapping ? 0.3 : 0 }}
      />
      <motion.span
        className={styles.bow}
        animate={
          unwrapping ? { y: -96, scale: 0.6, opacity: 0 } : { y: 0, scale: 1 }
        }
        transition={spring}
      >
        <span />
        <span />
      </motion.span>
      <motion.span
        className={styles.light}
        initial={{ opacity: 0 }}
        animate={unwrapping ? { opacity: 1, scale: 1.4 } : { opacity: 0 }}
        transition={{ duration: 0.5, delay: unwrapping ? 0.45 : 0 }}
        onAnimationComplete={unwrapping ? onUnwrapped : undefined}
      />
    </motion.button>
  )
}

export function enter(reduce: boolean, index: number) {
  return {
    initial: reduce ? { opacity: 0 } : { opacity: 0, y: 16 },
    animate: { opacity: 1, y: 0 },
    transition: {
      duration: reduce ? 0 : 0.5,
      delay: reduce ? 0 : index * 0.08,
      ease,
    },
  }
}

export function Characters({ bots }: { bots: { avatar: string }[] }) {
  const marks = bots.length
    ? bots.map((bot) => parseBotAvatar(bot.avatar))
    : [null]
  return (
    <div className={styles.characters} aria-hidden="true">
      {marks.map((mark, index) => (
        <BotMark
          key={index}
          className={styles.character}
          shape={mark?.shape ?? "blob"}
          color={mark?.color ?? "#fafafa"}
          state="celebrate"
          dimensional
        />
      ))}
    </div>
  )
}
