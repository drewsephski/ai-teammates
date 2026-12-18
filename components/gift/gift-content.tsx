import { useState, type ReactNode } from "react"
import Link from "next/link"
import { ArrowRightIcon, CheckIcon } from "lucide-react"

import { AppDownloadQr } from "@/components/app-download-qr"
import { BotMark } from "@/components/landing/bot/bot-mark"
import landing from "@/components/landing/bot/bot-landing.module.css"
import { iosAppStoreUrl, type MobilePlatform } from "@/lib/app-download"
import type { GiftRoutineChoice } from "@/lib/gift-policy"
import { describeSchedule } from "@/lib/routine-policy"
import type { GiftPreview, ClaimGiftResult } from "@/services/gifts"
import { GiftDownloads } from "./gift-downloads"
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
  const [claimed, setClaimed] = useState<{
    endsAt: Date
    chatId: string | null
  } | null>(
    gift.state === "yours" && gift.endsAt
      ? { endsAt: gift.endsAt, chatId: null }
      : null
  )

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
      <ul className={styles.inside}>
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
        {hasRoutines && (
          <li>
            <strong>Scheduled in your device’s time zone</strong>
            {routines.map(({ title, schedule, weeks, description }, index) => (
              <span key={index}>
                {title} · {description ?? describeSchedule(schedule, "UTC")}
                {weeks && ` · ${weeks} questions`}
              </span>
            ))}
            <span>
              Runs use your AI allowance. You can edit or pause them in
              Activity, even after Pro ends.
            </span>
          </li>
        )}
        <li>
          <strong>No card needed</strong>
          <span>Nothing renews or charges when it ends.</span>
        </li>
      </ul>
      <div className={styles.claim}>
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
                className={`${landing.secondaryButton} ${styles.wide}`}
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
      </div>
    </GiftLetter>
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
  const downloads = (
    <div className={styles.app}>
      <GiftDownloads />
      <p className={styles.fine}>
        Use the same sign-in method as here
        {account?.email
          ? ` with ${account.email}`
          : " with the same Krafty account"}
        .
        {device !== "android" &&
          " If you used Apple, choose Continue with Apple again."}
      </p>
    </div>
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
      </p>
      {device === null && (
        <AppDownloadQr
          size={132}
          value={iosAppStoreUrl}
          title="QR code that opens Krafty on the App Store"
        />
      )}
      {device && downloads}
      <Link
        href={web}
        className={`${device ? landing.secondaryButton : landing.button} ${styles.wide}`}
      >
        Continue on the web
        <ArrowRightIcon size={18} aria-hidden="true" />
      </Link>
      {!device && downloads}
      <p className={styles.fine}>
        The iPhone app is on the US App Store. The Android APK installs outside
        Google Play.{" "}
        <a className="underline" href="/download" rel="noreferrer">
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
