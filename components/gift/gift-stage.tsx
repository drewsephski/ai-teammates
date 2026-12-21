import { useEffect, useRef, useState, type ReactNode } from "react"
import { Gift } from "lucide-react"
import { useReducedMotion } from "motion/react"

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
  onUnwrap,
  children,
}: {
  recipientName: string
  senderName: string
  opened?: boolean
  demo?: boolean
  onUnwrap?: () => void
  children: (rewrap: () => void) => ReactNode
}) {
  const [stage, setStage] = useState<"wrapped" | "open" | "replay">("wrapped")
  const open = opened || stage === "open"
  const reduce = useReducedMotion()

  function unwrap() {
    // A soft double tap where the device supports it. iPhone has no vibration API.
    if (!reduce) navigator.vibrate?.([14, 70, 22])
    setStage("open")
    onUnwrap?.()
  }

  // A return from authentication or an existing claim skips the animation.
  return (
    <main
      className={styles.scene}
      data-demo={demo || undefined}
      data-open={open}
      data-opening={open && !opened}
    >
      <Motes />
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
              onClick={unwrap}
            >
              <span className={styles.box} aria-hidden="true">
                <span className={styles.bloom} />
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

// Warm glints drift up behind the stage. Fixed positions keep server and
// client renders identical; reduced motion hides them.
const motes = Array.from({ length: 14 }, (_, index) => ({
  left: `${(index * 61.8 + 7) % 100}%`,
  size: 2 + ((index * 5) % 4),
  duration: 11 + ((index * 7) % 9),
  delay: -((index * 3.7) % 18),
}))

function Motes() {
  return (
    <div className={styles.motes} aria-hidden="true">
      {motes.map((mote, index) => (
        <i
          key={index}
          style={{
            left: mote.left,
            width: mote.size,
            height: mote.size,
            animationDuration: `${mote.duration}s`,
            animationDelay: `${mote.delay}s`,
          }}
        />
      ))}
    </div>
  )
}

type Crew = { avatar: string }[]

export function Characters({ bots }: { bots: Crew }) {
  // The decorative row fits three faces. The letter lists every starter bot.
  const marks = bots.length
    ? bots.slice(0, 3).map((bot) => parseBotAvatar(bot.avatar))
    : [null]
  const [poked, setPoked] = useState<number | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  // A tap on a face is a small surprise, not a control: the faces stay out of
  // the accessibility tree and the tab order.
  function poke(index: number) {
    clearTimeout(timer.current)
    setPoked(index)
    timer.current = setTimeout(() => setPoked(null), 1200)
  }
  return (
    <div className={styles.crew} aria-hidden="true">
      {marks.map((mark, index) => (
        <div
          key={index}
          data-poked={poked === index || undefined}
          onPointerDown={() => poke(index)}
        >
          <BotMark
            shape={mark?.shape ?? "blob"}
            color={mark?.color ?? "#fafafa"}
            state={
              poked === null
                ? "celebrate"
                : poked === index
                  ? "playful"
                  : "happy"
            }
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
