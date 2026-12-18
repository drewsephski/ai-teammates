"use client"

import { useRef, useState } from "react"
import Link from "next/link"
import { ArrowUpRight, Gift, RotateCcw } from "lucide-react"

import { BotMark } from "@/components/landing/bot/bot-mark"
import { androidDownloadPath, iosAppStoreUrl } from "@/lib/app-download"
import styles from "./gift-demo.module.css"

const crew = [
  { shape: "cloud", color: "#d9f38b" },
  { shape: "blob", color: "#b5a7fc" },
  { shape: "pebble", color: "#ff8a19" },
] as const

function Downloads() {
  return (
    <nav aria-label="Download Krafty" className={styles.downloads}>
      <a
        href={iosAppStoreUrl}
        aria-label="Download for iPhone on the US App Store"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M17.1 12.6c0-2.1 1.2-3.6 3-4.6a6.3 6.3 0 0 0-4.9-2.5c-1.7 0-3.3 1-4.1 1s-2.2-1-3.8-.9C4.4 5.7 2 8.4 2 12.3c0 2.4.9 5.1 2 6.9 1 1.5 2.1 3.5 3.8 3.5 1.5-.1 2.2-1 4.1-1 1.8 0 2.4 1 4 1 1.7 0 2.8-1.8 3.8-3.3.7-1.1 1.1-2.3 1.3-2.8a5.1 5.1 0 0 1-3.9-4ZM15.9.5c-1.2.1-2.7.9-3.5 1.8a5 5 0 0 0-1.2 3.4c1.3.1 2.7-.6 3.5-1.6a5 5 0 0 0 1.2-3.6Z" />
        </svg>
        <span>
          iPhone<small>App Store</small>
        </span>
      </a>
      <a href={androidDownloadPath} aria-label="Download for Android (APK)">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path
            fillRule="evenodd"
            d="M6.5 8.5 4.6 5.2a.5.5 0 0 1 .9-.5l1.9 3.3a12.2 12.2 0 0 1 9.2 0l1.9-3.3a.5.5 0 0 1 .9.5l-1.9 3.3A11.5 11.5 0 0 1 24 18H0a11.5 11.5 0 0 1 6.5-9.5ZM6.6 15a1.1 1.1 0 1 0 0-2.2 1.1 1.1 0 1 0 0 2.2Zm10.8 0a1.1 1.1 0 1 0 0-2.2 1.1 1.1 0 1 0 0 2.2Z"
          />
        </svg>
        <span>
          Android<small>APK download</small>
        </span>
      </a>
    </nav>
  )
}

function Reveal({ onReplay }: { onReplay: () => void }) {
  return (
    <section className={styles.reveal} aria-labelledby="crew-title">
      <div className={styles.crew} aria-hidden="true">
        {crew.map((bot) => (
          <div key={bot.shape}>
            <BotMark {...bot} state="celebrate" dimensional />
          </div>
        ))}
      </div>
      <h1 id="crew-title" tabIndex={-1} ref={focusHeading}>
        Meet your <em>crew.</em>
      </h1>
      <figure className={styles.note}>
        <blockquote>
          Next time the group chat can’t decide where to eat, let these three
          find a spot, check the menu, and plan the night. Glad you’re here!
        </blockquote>
        <figcaption>— Drew</figcaption>
      </figure>
      <div className={styles.actions}>
        <p>This is a demo gift. There’s nothing to claim.</p>
        <Downloads />
        <div className={styles.links}>
          <button type="button" onClick={onReplay}>
            <RotateCcw size={15} aria-hidden="true" /> Wrap it back up
          </button>
          <Link href="/" prefetch={false}>
            Explore Krafty <ArrowUpRight size={16} aria-hidden="true" />
          </Link>
        </div>
      </div>
    </section>
  )
}

function focusHeading(heading: HTMLHeadingElement | null) {
  heading?.focus({ preventScroll: true })
}

export function GiftDemo() {
  const [open, setOpen] = useState(false)
  const unwrap = useRef<HTMLButtonElement>(null)

  return (
    <main className={styles.scene} data-open={open}>
      <div className={styles.brand}>
        <BotMark shape="blob" color="#fff3df" compact active={false} />
        Krafty <span>Gift demo</span>
      </div>
      <div className={styles.stage}>
        <div className={styles.wrapped} inert={open} aria-hidden={open}>
          <h1>
            A gift for <em>you</em>
          </h1>
          <p>From Drew</p>
          <button
            type="button"
            className={styles.unwrap}
            ref={unwrap}
            onClick={() => setOpen(true)}
          >
            <span className={styles.box} aria-hidden="true">
              <span className={styles.back} />
              <span className={styles.light} />
              <span className={styles.front} />
              <span className={styles.lid} />
              {open && (
                <span className={styles.burst}>
                  {Array.from({ length: 20 }, (_, i) => (
                    <span key={i} style={{ transform: `rotate(${i * 18}deg)` }}>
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
        {open && (
          <Reveal
            onReplay={() => {
              setOpen(false)
              requestAnimationFrame(() =>
                unwrap.current?.focus({ preventScroll: true })
              )
            }}
          />
        )}
      </div>
    </main>
  )
}
