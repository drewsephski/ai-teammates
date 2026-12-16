"use client"

import { useState } from "react"
import Link from "next/link"
import { SignOutButton } from "@clerk/nextjs"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import { ArrowRightIcon, CheckIcon } from "lucide-react"

import { claimGift } from "@/actions/gifts"
import { AppDownloadQr } from "@/components/app-download-qr"
import { BotMark } from "@/components/landing/bot/bot-mark"
import landing from "@/components/landing/bot/bot-landing.module.css"
import {
  androidDownloadPath,
  iosAppStoreUrl,
  type MobilePlatform,
} from "@/lib/app-download"
import { parseBotAvatar } from "@/lib/bot-avatar"
import type { GiftPreview } from "@/services/gifts"
import styles from "./gift.module.css"

type Open = Extract<GiftPreview, { state: "available" | "yours" }>

const endDate = new Intl.DateTimeFormat("en-US", {
  month: "long",
  day: "numeric",
  year: "numeric",
  // The server renders this too; one zone keeps both renders the same
  timeZone: "UTC",
})

const ease = [0.2, 0.7, 0.2, 1] as const

function focusHeading(heading: HTMLHeadingElement | null) {
  heading?.focus()
}

export function GiftExperience({
  token,
  preview,
  account,
  device,
  opened,
}: {
  token: string
  preview: GiftPreview
  account: { email: string | null } | null
  device: MobilePlatform | null
  opened: boolean
}) {
  if (preview.state !== "available" && preview.state !== "yours")
    return (
      <GiftNotice
        state={preview.state}
        signInHref={account ? undefined : giftAuthHref("sign-in", token)}
      />
    )
  return (
    <GiftReveal
      token={token}
      gift={preview}
      account={account}
      device={device}
      opened={opened}
    />
  )
}

function GiftReveal({
  token,
  gift,
  account,
  device,
  opened,
}: {
  token: string
  gift: Open
  account: { email: string | null } | null
  device: MobilePlatform | null
  opened: boolean
}) {
  const reduce = useReducedMotion()
  const [stage, setStage] = useState<"wrapped" | "unwrapping" | "open">(
    gift.state === "yours" || opened ? "open" : "wrapped"
  )
  const [claimed, setClaimed] = useState<{
    endsAt: Date
    chatId: string | null
  } | null>(
    gift.state === "yours" && gift.endsAt
      ? { endsAt: gift.endsAt, chatId: null }
      : null
  )

  function unwrap() {
    if (stage !== "wrapped") return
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
            <span className={styles.wordmark}>Krafty</span>
            <h1 id="gift-for" className={styles.title}>
              A gift for {gift.recipientName}
            </h1>
            <GiftBox
              unwrapping={stage === "unwrapping"}
              reduce={!!reduce}
              onOpen={unwrap}
              onUnwrapped={() => setStage("open")}
            />
            <p className={styles.from}>From {gift.senderName}</p>
            <button
              type="button"
              className={landing.button}
              onClick={unwrap}
              disabled={stage === "unwrapping"}
            >
              Unwrap your gift
            </button>
          </motion.section>
        ) : claimed ? (
          <Claimed
            key="claimed"
            gift={gift}
            claimed={claimed}
            account={account}
            device={device}
            reduce={!!reduce}
          />
        ) : (
          <Revealed
            key="open"
            token={token}
            gift={gift}
            account={account}
            reduce={!!reduce}
            onClaimed={setClaimed}
            focusOnMount={!opened}
          />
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

function enter(reduce: boolean, index: number) {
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

function Characters({ bots }: { bots: Open["bots"] }) {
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

function giftAuthHref(page: "sign-in" | "sign-up", token: string) {
  return `/${page}?redirect_url=${encodeURIComponent(`/gift/${token}?opened=1`)}`
}

function Revealed({
  token,
  gift,
  account,
  reduce,
  onClaimed,
  focusOnMount,
}: {
  token: string
  gift: Open
  account: { email: string | null } | null
  reduce: boolean
  onClaimed: (claimed: { endsAt: Date; chatId: string | null }) => void
  focusOnMount: boolean
}) {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState("")
  const back = `/gift/${token}?opened=1`
  const months = `${gift.months} ${gift.months === 1 ? "month" : "months"}`

  async function claim() {
    if (pending) return
    setPending(true)
    setError("")
    try {
      const result = await claimGift(token)
      if (result.ok)
        onClaimed({ endsAt: new Date(result.endsAt), chatId: result.chatId })
      else setError(result.error)
    } catch {
      setError("Couldn't claim your gift. Check your connection and try again.")
    } finally {
      setPending(false)
    }
  }

  return (
    <motion.section
      className={styles.open}
      exit={{ opacity: 0 }}
      transition={{ duration: reduce ? 0 : 0.2 }}
      aria-labelledby="gift-title"
    >
      <motion.div {...enter(reduce, 0)}>
        <Characters bots={gift.bots} />
      </motion.div>
      <motion.h1
        id="gift-title"
        className={styles.title}
        tabIndex={-1}
        ref={focusOnMount ? focusHeading : undefined}
        {...enter(reduce, 1)}
      >
        {gift.recipientName}, this is for you.
      </motion.h1>
      <motion.figure className={styles.note} {...enter(reduce, 2)}>
        <blockquote>{gift.message}</blockquote>
        <figcaption>{gift.senderName}</figcaption>
      </motion.figure>
      <motion.ul className={styles.inside} {...enter(reduce, 3)}>
        <li>
          <strong>Krafty Pro for {months}</strong>
          <span>
            Monthly AI usage
            {gift.computerHours > 0
              ? ` and ${gift.computerHours} ${gift.computerHours === 1 ? "hour" : "hours"} of cloud computer time`
              : " without cloud computer time"}
            .
          </span>
        </li>
        {gift.bots.length > 0 && (
          <li>
            <strong>
              {gift.bots.length === 1
                ? "A bot set up for you"
                : `${gift.bots.length} bots set up for you`}
            </strong>
            <span>
              {gift.bots.map((bot) => `${bot.name}, ${bot.job}`).join(" · ")}
            </span>
          </li>
        )}
        <li>
          <strong>No card needed</strong>
          <span>Nothing renews or charges when it ends.</span>
        </li>
      </motion.ul>
      <motion.div className={styles.claim} {...enter(reduce, 4)}>
        {gift.emailHint && (
          <p className={styles.fine}>
            This gift is for {gift.emailHint}. Use that address to claim it.
          </p>
        )}
        {account ? (
          <>
            <button
              type="button"
              className={`${landing.button} ${styles.wide}`}
              onClick={claim}
              disabled={pending}
            >
              {pending ? "Claiming your gift…" : "Claim your gift"}
            </button>
            {account.email && (
              <p className={styles.fine}>Claiming as {account.email}.</p>
            )}
            <SignOutButton redirectUrl={back}>
              <button type="button" className={styles.switchAccount}>
                Use a different account
              </button>
            </SignOutButton>
          </>
        ) : (
          <>
            <p className={styles.fine}>
              Use the same sign-in method here and in the app. If you use Apple,
              choose the same Apple Account both times.
              {gift.emailHint && " Hide My Email may use a different address."}
            </p>
            <Link
              href={giftAuthHref("sign-up", token)}
              prefetch={false}
              className={`${landing.button} ${styles.wide}`}
            >
              Create your account to claim
            </Link>
            <Link
              href={giftAuthHref("sign-in", token)}
              prefetch={false}
              className={`${landing.secondaryButton} ${styles.wide}`}
            >
              I already have an account
            </Link>
          </>
        )}
        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
      </motion.div>
    </motion.section>
  )
}

function Claimed({
  gift,
  claimed,
  account,
  device,
  reduce,
}: {
  gift: Open
  claimed: { endsAt: Date; chatId: string | null }
  account: { email: string | null } | null
  device: MobilePlatform | null
  reduce: boolean
}) {
  const { ended } = gift
  const web = claimed.chatId ? `/chats/${claimed.chatId}` : "/workspace"
  const android = device === "android"
  const appFirst = device === "ios"
  const app = (
    <li key="app" className={styles.option}>
      <span className={styles.optionLabel}>
        {android ? "On Android" : "On your iPhone"}
      </span>
      {device === null ? (
        <div className={styles.qr}>
          <AppDownloadQr
            size={148}
            value={iosAppStoreUrl}
            title="QR code that opens Krafty on the App Store"
          />
        </div>
      ) : null}
      <a
        href={android ? androidDownloadPath : iosAppStoreUrl}
        rel="noreferrer"
        className={`${appFirst ? landing.button : landing.secondaryButton} ${styles.wide}`}
      >
        {android ? "Download Android APK" : "Download on the App Store"}
      </a>
      <p className={styles.fine}>
        Use the same sign-in method as here
        {account?.email
          ? ` with ${account.email}`
          : " with the same Krafty account"}
        .{!android && " If you used Apple, choose Continue with Apple again."}
      </p>
    </li>
  )
  const webOption = (
    <li key="web" className={styles.option}>
      <span className={styles.optionLabel}>In your browser</span>
      <Link
        href={web}
        className={`${appFirst ? landing.secondaryButton : landing.button} ${styles.wide}`}
      >
        Continue on the web
        <ArrowRightIcon size={18} aria-hidden="true" />
      </Link>
    </li>
  )

  return (
    <motion.section className={styles.open} aria-labelledby="claimed-title">
      <motion.div {...enter(reduce, 0)}>
        <Characters bots={gift.bots} />
      </motion.div>
      <motion.span className={styles.check} {...enter(reduce, 1)}>
        <CheckIcon size={20} aria-hidden="true" />
      </motion.span>
      <motion.h1
        id="claimed-title"
        className={styles.title}
        tabIndex={-1}
        ref={gift.state === "available" ? focusHeading : undefined}
        {...enter(reduce, 1)}
      >
        {ended ? "Your gift has ended." : `It’s yours, ${gift.recipientName}.`}
      </motion.h1>
      <motion.p className={styles.lede} {...enter(reduce, 2)}>
        {ended
          ? "Your gifted Pro access ended on "
          : "Your gifted Pro access ends on "}
        <time dateTime={claimed.endsAt.toISOString()}>
          {endDate.format(claimed.endsAt)}
        </time>
        .{!ended && " Your gift ends automatically."}
        {!ended &&
          gift.state === "available" &&
          gift.bots.length > 0 &&
          (gift.bots.length === 1
            ? ` ${gift.bots[0].name} is waiting for you.`
            : " Your bots are waiting for you.")}
      </motion.p>
      <motion.ul className={styles.options} {...enter(reduce, 3)}>
        {appFirst ? [app, webOption] : [webOption, app]}
      </motion.ul>
      <motion.p className={styles.fine} {...enter(reduce, 4)}>
        {android ? (
          "The APK installs outside Google Play. You can also use Krafty in your browser."
        ) : (
          <>
            The iPhone app is on the US App Store. You can also use Krafty in
            your browser.
            {device === null && (
              <>
                {" "}
                <a className="underline" href="/download" rel="noreferrer">
                  Android installation options
                </a>
              </>
            )}
          </>
        )}
      </motion.p>
    </motion.section>
  )
}

const notices = {
  invalid: {
    title: "This gift link isn't valid",
    body: "Check that you scanned the whole code, or ask the person who gave it to you.",
  },
  revoked: {
    title: "This gift is no longer available",
    body: "Ask the person who gave it to you for a new one.",
  },
  expired: {
    title: "This gift link has expired",
    body: "Ask the person who gave it to you for a new one.",
  },
  claimed: {
    title: "This gift has already been claimed",
    body: "Each gift can be claimed once. If it was meant for you, ask the person who gave it to you.",
  },
} as const

function GiftNotice({
  state,
  signInHref,
}: {
  state: keyof typeof notices
  signInHref?: string
}) {
  const showSignIn = state === "claimed" && signInHref
  return (
    <main className={styles.stage}>
      <section className={styles.notice} aria-labelledby="notice-title">
        <BotMark className={styles.noticeMark} shape="blob" color="#a5a5a5" />
        <h1 id="notice-title" className={styles.title}>
          {notices[state].title}
        </h1>
        <p className={styles.lede}>
          {showSignIn
            ? "If you claimed it, sign in with the same Krafty account to open it again."
            : notices[state].body}
        </p>
        {showSignIn ? (
          <Link href={signInHref} prefetch={false} className={landing.button}>
            Sign in to Krafty
          </Link>
        ) : (
          <Link href="/" className={landing.secondaryButton}>
            Go to Krafty
          </Link>
        )}
      </section>
    </main>
  )
}
