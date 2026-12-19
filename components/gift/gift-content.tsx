import { useState, type ReactNode } from "react"
import Link from "next/link"
import {
  ArrowRightIcon,
  CalendarClockIcon,
  CheckIcon,
  GiftIcon,
  SparklesIcon,
} from "lucide-react"

import { AppDownloadQr } from "@/components/app-download-qr"
import { ChatAvatar } from "@/components/chat-avatar"
import { BotMark } from "@/components/landing/bot/bot-mark"
import landing from "@/components/landing/bot/bot-landing.module.css"
import { iosAppStoreUrl, type MobilePlatform } from "@/lib/app-download"
import { GIFT_MAX_BOTS, type GiftRoutineChoice } from "@/lib/gift-policy"
import { describeSchedule } from "@/lib/routine-policy"
import type { GiftPreview, ClaimGiftResult } from "@/services/gifts"
import { GiftDownloads } from "./gift-downloads"
import { GiftBotExamples } from "./gift-examples"
import { Characters, GiftLetter, focusHeading, GiftStage } from "./gift-stage"
import styles from "./gift.module.css"

type GiftAccount = {
  email: string | null
  claim: (choice?: GiftRoutineChoice) => Promise<ClaimGiftResult>
  switchAccount: ReactNode
}

type Open = Extract<GiftPreview, { state: "available" | "yours" }>

const endDate = new Intl.DateTimeFormat("en-US", {
  month: "long",
  day: "numeric",
  year: "numeric",
  // The server renders this too; one zone keeps both renders the same
  timeZone: "UTC",
})

export function GiftContent({
  token,
  preview,
  account,
  device,
  opened,
}: {
  token: string
  preview: GiftPreview
  account: GiftAccount | null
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
      key={token}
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
  account: GiftAccount | null
  device: MobilePlatform | null
  opened: boolean
}) {
  const [receipt, setClaimed] = useState<{
    endsAt: Date
    chatId: string | null
  } | null>(null)
  const claimed =
    gift.state === "yours" && gift.endsAt
      ? { endsAt: gift.endsAt, chatId: gift.chatId ?? null }
      : receipt

  return (
    <GiftStage
      recipientName={gift.recipientName}
      senderName={gift.senderName}
      opened={!!claimed || opened}
    >
      {() =>
        claimed ? (
          <Claimed
            key="claimed"
            gift={gift}
            claimed={claimed}
            account={account}
            device={device}
          />
        ) : (
          <Revealed
            key="open"
            token={token}
            gift={gift}
            account={account}
            onClaimed={setClaimed}
            focusOnMount={!opened}
          />
        )
      }
    </GiftStage>
  )
}

function giftAuthHref(page: "sign-in" | "sign-up", token: string) {
  return `/${page}?redirect_url=${encodeURIComponent(`/gift/${token}?opened=1`)}`
}

function Revealed({
  token,
  gift,
  account,
  onClaimed,
  focusOnMount,
}: {
  token: string
  gift: Open
  account: GiftAccount | null
  onClaimed: (claimed: { endsAt: Date; chatId: string | null }) => void
  focusOnMount: boolean
}) {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState("")
  const months = `${gift.months} ${gift.months === 1 ? "month" : "months"}`

  const routines = gift.bots.flatMap((bot) =>
    bot.routine ? [bot.routine] : []
  )
  const hasRoutines = routines.length > 0
  async function claim(enabled: boolean) {
    if (!account || pending) return
    setPending(true)
    setError("")
    try {
      const result = await account.claim(
        hasRoutines
          ? {
              enabled,
              timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            }
          : undefined
      )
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
    <GiftLetter
      bots={gift.bots}
      senderName={gift.senderName}
      message={gift.message}
      title={
        <>
          {gift.recipientName}, this is <em>for you.</em>
        </>
      }
      focusOnMount={focusOnMount}
    >
      <div className={styles.app}>
        <GiftDownloads />
        <p className={styles.fine}>
          {gift.bots.length
            ? "Claim your gift below to save your bots to your Krafty account."
            : "Claim your gift below to activate Krafty Pro."}{" "}
          Then use the same account in the app.
        </p>
      </div>
      <GiftBotExamples bots={gift.bots} />
      <section className={styles.inside} aria-labelledby="inside-title">
        <h2 id="inside-title" className={styles.label}>
          What’s inside
        </h2>
        <ul>
          {gift.bots.map((bot, index) => (
            <li key={index}>
              <BotIcon avatar={bot.avatar} />
              <div>
                <strong>{bot.name}</strong>
                <span>{bot.job}</span>
                {bot.routine && (
                  <span className={styles.routine}>
                    <CalendarClockIcon size={14} aria-hidden="true" />
                    <span>
                      {bot.routine.title} ·{" "}
                      {bot.routine.description ??
                        describeSchedule(bot.routine.schedule, "UTC")}
                      {bot.routine.weeks
                        ? ` · ${bot.routine.weeks} questions`
                        : null}
                    </span>
                  </span>
                )}
              </div>
            </li>
          ))}
          <li>
            <span className={styles.icon}>
              <SparklesIcon size={16} aria-hidden="true" />
            </span>
            <div>
              <strong>{months} of Krafty Pro</strong>
              <span>
                Connect unlimited apps and build a team of up to {GIFT_MAX_BOTS}{" "}
                bots.
              </span>
              <span>
                Each month: an AI allowance
                {gift.computerHours > 0 &&
                  ` and ${hours(gift.computerHours)} of cloud computer time`}
                .
              </span>
            </div>
          </li>
          <li>
            <span className={styles.icon}>
              <GiftIcon size={16} aria-hidden="true" />
            </span>
            <div>
              <strong>Nothing to pay</strong>
              <span>No card needed, and it won’t renew or charge you.</span>
            </div>
          </li>
        </ul>
      </section>
      <div className={styles.claim}>
        {hasRoutines && (
          <p className={styles.fine}>
            {routines.length === 1
              ? "This routine runs on its own in your time zone and uses your AI allowance. Pause or change it anytime in Activity."
              : "These routines run on their own in your time zone and use your AI allowance. Pause or change them anytime in Activity."}
          </p>
        )}
        {gift.emailHint && (
          <p className={styles.fine}>
            Sent to <strong>{gift.emailHint}</strong>. Claim it with that email.
          </p>
        )}
        {account ? (
          <>
            <button
              type="button"
              className={`${landing.button} ${styles.wide}`}
              onClick={() => claim(true)}
              disabled={pending}
            >
              {pending
                ? "Claiming your gift…"
                : hasRoutines
                  ? "Claim & start routines"
                  : "Claim your gift"}
            </button>
            {hasRoutines && (
              <button
                type="button"
                className={`${landing.secondaryButton} ${styles.ghost} ${styles.wide}`}
                onClick={() => claim(false)}
                disabled={pending}
              >
                Claim with routines paused
              </button>
            )}
            {account.email && (
              <p className={styles.fine}>Claiming as {account.email}.</p>
            )}
            {account.switchAccount}
          </>
        ) : (
          <>
            <Link
              href={giftAuthHref("sign-up", token)}
              prefetch={false}
              className={`${landing.button} ${styles.wide}`}
            >
              Create an account to claim
            </Link>
            <Link
              href={giftAuthHref("sign-in", token)}
              prefetch={false}
              className={`${landing.secondaryButton} ${styles.ghost} ${styles.wide}`}
            >
              I already have an account
            </Link>
            <p className={styles.fine}>
              If you use Apple, choose the same Apple Account both times.
              {gift.emailHint && " Hide My Email may show a different address."}
            </p>
          </>
        )}
        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
      </div>
    </GiftLetter>
  )
}

function hours(count: number) {
  return `${count} ${count === 1 ? "hour" : "hours"}`
}

function BotIcon({ avatar }: { avatar: string }) {
  return (
    <span className={styles.icon} aria-hidden="true">
      <ChatAvatar seed={avatar} className="size-[26px]" />
    </span>
  )
}

function Claimed({
  gift,
  claimed,
  account,
  device,
}: {
  gift: Open
  claimed: { endsAt: Date; chatId: string | null }
  account: GiftAccount | null
  device: MobilePlatform | null
}) {
  const { ended } = gift
  const web = claimed.chatId ? `/chats/${claimed.chatId}` : "/workspace"
  const ready =
    gift.bots.length === 1
      ? `${gift.bots[0].name} is ready when you are. `
      : gift.bots.length > 1
        ? "Your bots are ready when you are. "
        : ""
  const until = (
    <time dateTime={claimed.endsAt.toISOString()}>
      {endDate.format(claimed.endsAt)}
    </time>
  )
  const continueOnWeb = (
    <Link
      href={web}
      className={`${device ? `${landing.secondaryButton} ${styles.ghost}` : landing.button} ${styles.wide}`}
    >
      Continue on the web
      <ArrowRightIcon size={18} aria-hidden="true" />
    </Link>
  )

  return (
    <section className={styles.open} aria-labelledby="claimed-title">
      <Characters bots={gift.bots} />
      <span className={styles.check}>
        <CheckIcon size={20} aria-hidden="true" />
      </span>
      <h1
        id="claimed-title"
        className={styles.title}
        tabIndex={-1}
        ref={gift.state === "available" ? focusHeading : undefined}
      >
        {ended ? "Your gift has ended." : `It’s yours, ${gift.recipientName}.`}
      </h1>
      <p className={styles.lede}>
        {ended ? (
          <>Your gifted Pro access ended on {until}.</>
        ) : (
          <>
            {claimed.chatId && ready}
            Krafty Pro runs until {until}, then simply ends. Nothing to cancel.
          </>
        )}
      </p>
      {!device && continueOnWeb}
      <div className={styles.app}>
        <h2 className={styles.label}>
          {device ? "Get the app" : "Or get the app on your phone"}
        </h2>
        {!device && (
          <figure className={styles.qr}>
            <AppDownloadQr
              size={132}
              value={iosAppStoreUrl}
              title="QR code that opens Krafty on the App Store"
            />
            <figcaption className={styles.fine}>
              Scan with your iPhone camera
            </figcaption>
          </figure>
        )}
        <GiftDownloads />
        <p className={styles.fine}>
          Then sign in the same way you did here
          {account?.email ? `, with ${account.email}` : ""}.
          {device !== "android" && " If you used Apple, choose Apple again."}
        </p>
      </div>
      {device && continueOnWeb}
      <p className={styles.footnote}>
        iPhone app on the US App Store. The Android app installs outside Google
        Play.{" "}
        <a href="/download" rel="noreferrer">
          Installation help
        </a>
      </p>
    </section>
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
          <>
            <Link href={signInHref} prefetch={false} className={landing.button}>
              Sign in to Krafty
            </Link>
            <GiftDownloads />
          </>
        ) : (
          <Link href="/" className={landing.secondaryButton}>
            Go to Krafty
          </Link>
        )}
      </section>
    </main>
  )
}
