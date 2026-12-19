import { useState, type ReactNode } from "react"
import { Gift } from "lucide-react"

import { BotMark } from "@/components/landing/bot/bot-mark"
import { parseBotAvatar } from "@/lib/bot-avatar"
import styles from "./gift-stage.module.css"

export function focusHeading(heading: HTMLElement | null) {
  heading?.focus({ preventScroll: true })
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
  children: (rewrap: () => void) => ReactNode
}) {
  const [stage, setStage] = useState<"wrapped" | "open" | "replay">("wrapped")
  const open = opened || stage === "open"

  // A return from authentication or an existing claim skips the animation.
  return (
    <main
      className={styles.scene}
      data-demo={demo || undefined}
      data-open={open}
      data-opening={open && !opened}
    >
      <div className={styles.brand}>
        <BotMark shape="blob" color="#fff3df" compact active={false} />
        Krafty {demo && <span>Gift demo</span>}
      </div>
      <div className={styles.stage}>
        {!opened && (
          <div className={styles.wrapped} inert={open} aria-hidden={open}>
            <h1>
              A gift for <em>{recipientName}</em>
            </h1>
            <p>From {senderName}</p>
            <button
              type="button"
              className={styles.unwrap}
              ref={stage === "replay" ? focusHeading : undefined}
              onClick={() => setStage("open")}
            >
              <span className={styles.box} aria-hidden="true">
                <span className={styles.parcel} />
                <span className={styles.back} />
                <span className={styles.light} />
                <span className={styles.front} />
                <span className={styles.lid} />
                {open && (
                  <span className={styles.burst}>
                    {Array.from({ length: 20 }, (_, i) => (
                      <span
                        key={i}
                        style={{ transform: `rotate(${i * 18}deg)` }}
                      >
                        <i />
                      </span>
                    ))}
                  </span>
                )}
              </span>
              <span className={styles.cta}>
                <Gift size={19} aria-hidden="true" /> Unwrap your gift
              </span>
            </button>
          </div>
        )}
        {open && children(() => setStage("replay"))}
      </div>
    </main>
  )
}

type Crew = { avatar: string }[]

export function Characters({ bots }: { bots: Crew }) {
  // The decorative row fits three faces. The letter lists every starter bot.
  const marks = bots.length
    ? bots.slice(0, 3).map((bot) => parseBotAvatar(bot.avatar))
    : [null]
  return (
    <div className={styles.crew} aria-hidden="true">
      {marks.map((mark, index) => (
        <div key={index}>
          <BotMark
            shape={mark?.shape ?? "blob"}
            color={mark?.color ?? "#fafafa"}
            state="celebrate"
            dimensional
          />
        </div>
      ))}
    </div>
  )
}

export function GiftLetter({
  bots,
  title,
  message,
  senderName,
  children,
  focusOnMount = true,
}: {
  bots: Crew
  title: ReactNode
  message: string
  senderName: string
  children: ReactNode
  focusOnMount?: boolean
}) {
  return (
    <section className={styles.reveal} aria-labelledby="gift-title">
      <Characters bots={bots} />
      <h1
        id="gift-title"
        tabIndex={-1}
        ref={focusOnMount ? focusHeading : undefined}
      >
        {title}
      </h1>
      <figure className={styles.note}>
        <blockquote>{message}</blockquote>
        <figcaption>— {senderName}</figcaption>
      </figure>
      <div className={styles.actions}>{children}</div>
    </section>
  )
}
