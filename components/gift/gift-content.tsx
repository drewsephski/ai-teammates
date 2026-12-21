import { useEffect, useState, type ReactNode } from "react"
import Link from "next/link"
import {
  ArrowRightIcon,
  CalendarClockIcon,
  CheckIcon,
  MessagesSquareIcon,
  SparklesIcon,
} from "lucide-react"

import { AppDownloadQr } from "@/components/app-download-qr"
import { ChatAvatar } from "@/components/chat-avatar"
import { BotMark } from "@/components/landing/bot/bot-mark"
import landing from "@/components/landing/bot/bot-landing.module.css"
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion"
import { iosAppStoreUrl, type MobilePlatform } from "@/lib/app-download"
import {
  GIFT_MAX_BOTS,
  giftRoutineAvailability,
  type GiftRoutineChoice,
} from "@/lib/gift-policy"
import { describeSchedule, timeZoneSchema } from "@/lib/routine-policy"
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
      onUnwrap={() => {
        // Back from either auth form should restore this letter without
        // adding an extra history entry for the wrapped box.
        window.history.replaceState(null, "", "?opened=1")
      }}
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

function browserZone() {
  return timeZoneSchema.safeParse(
    Intl.DateTimeFormat().resolvedOptions().timeZone
  ).data
}

function useGiftSchedule(bots: Open["bots"]) {
  const finite = bots.some(({ routine }) => routine?.lastDate)
  const [local, setLocal] = useState<{
    bots: Open["bots"]
    timezone: string
  } | null>()

  useEffect(() => {
    if (!finite) return
    let timer: ReturnType<typeof setTimeout> | undefined
    function refresh() {
      clearTimeout(timer)
      const timezone = browserZone()
      if (!timezone) return setLocal(null)
      const now = new Date()
      let next = Infinity
      const starters = bots.map((bot) => {
        const { routine } = bot
        if (!routine?.lastDate) return bot
        const { upcoming, lastRun } = giftRoutineAvailability(
          { lastDate: routine.lastDate, time: routine.schedule.time },
          timezone,
          now
        )
        if (upcoming && lastRun) next = Math.min(next, lastRun.getTime())
        return upcoming ? bot : { ...bot, routine: undefined }
      })
      setLocal({ bots: starters, timezone })
      // A series can outlast the browser's maximum timer delay.
      if (Number.isFinite(next))
        timer = setTimeout(
          refresh,
          Math.min(next - now.getTime(), 2_147_483_647)
        )
    }
    refresh()
    document.addEventListener("visibilitychange", refresh)
    return () => {
      clearTimeout(timer)
      document.removeEventListener("visibilitychange", refresh)
    }
  }, [bots, finite])

  return {
    bots: finite
      ? (local?.bots ?? bots.map((bot) => ({ ...bot, routine: undefined })))
      : bots,
    timezone: finite ? local?.timezone : undefined,
    checking: finite && local === undefined,
    unavailable: finite && local === null,
  }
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
  const { bots, timezone, checking, unavailable } = useGiftSchedule(gift.bots)
  const configured = gift.bots.some((bot) => bot.routine)
  const routines = bots.flatMap(({ name, routine }) =>
    routine ? [{ name, routine }] : []
  )
  const hasRoutines = routines.length > 0
  async function claim(enabled: boolean) {
    if (!account || pending || checking || unavailable) return
    setPending(true)
    setError("")
    try {
      let choice: GiftRoutineChoice | undefined
      if (configured) {
        const zone = timezone ?? browserZone()
        if (!zone)
          return setError("Check your device’s time zone and try again.")
        choice = { enabled, timezone: zone }
      }
      const result = await account.claim(choice)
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
      <GiftBotExamples bots={bots} />
      <GiftDetails gift={{ ...gift, bots }} routines={routines} />
      <div className={styles.claim}>
        {unavailable && (
          <p className={styles.error} role="alert">
            Check your device’s time zone and reload this page.
          </p>
        )}
        {configured && !hasRoutines && !checking && !unavailable && (
          <p className={styles.fine}>
            This series has ended. You can still claim your bots.
          </p>
        )}
        <p className={styles.fine}>
          {gift.bots.length
            ? "Claim first to save your bots to your account."
            : "Claim here to activate Krafty Pro."}{" "}
          Then get Krafty on the App Store or for Android.
        </p>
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
              onClick={() => claim(hasRoutines)}
              disabled={pending || checking || unavailable}
            >
              {checking
                ? "Checking schedules…"
                : pending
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

function GiftDetails({
  gift,
  routines,
}: {
  gift: Open
  routines: {
    name: string
    routine: NonNullable<Open["bots"][number]["routine"]>
  }[]
}) {
  const { bots, months, computerHours } = gift
  return (
    <section className={styles.inside} aria-labelledby="gift-inside">
      <h2 id="gift-inside" className={styles.label}>
        What’s inside
      </h2>
      <Accordion multiple keepMounted>
        <AccordionItem value="pro">
          <AccordionTrigger className={styles.trigger}>
            <SparklesIcon size={20} aria-hidden="true" />
            <span>
              <strong>
                {months} {months === 1 ? "month" : "months"} of Krafty Pro
              </strong>
              <span>Starts when you claim. No card or renewal.</span>
            </span>
          </AccordionTrigger>
          <AccordionContent className={styles.panel}>
            <p className={styles.fine}>
              Connect unlimited apps and create up to {GIFT_MAX_BOTS} bots. Each
              month includes an AI allowance
              {computerHours > 0 &&
                ` and ${computerHours} ${computerHours === 1 ? "hour" : "hours"} of cloud computer time`}
              .
            </p>
          </AccordionContent>
        </AccordionItem>
        {bots.length > 0 && (
          <AccordionItem value="bots">
            <AccordionTrigger className={styles.trigger}>
              <MessagesSquareIcon size={20} aria-hidden="true" />
              <span>
                <strong>
                  {bots.length === 1
                    ? `Meet ${bots[0].name}`
                    : `Meet your ${bots.length} bots`}
                </strong>
                <span>
                  {bots.length === 1
                    ? "Joins your account when you claim."
                    : "They join your account when you claim."}
                </span>
              </span>
            </AccordionTrigger>
            <AccordionContent className={styles.panel}>
              <ul>
                {bots.map((bot, index) => (
                  <li key={index}>
                    <ChatAvatar
                      seed={bot.avatar}
                      className="size-[30px]"
                      identity={bot.name}
                      interactive
                    />
                    <div>
                      <strong>{bot.name}</strong>
                      <span>{bot.job}</span>
                    </div>
                  </li>
                ))}
              </ul>
            </AccordionContent>
          </AccordionItem>
        )}
      </Accordion>
      {routines.length > 0 && (
        <section className={styles.routines} aria-label="Scheduled routines">
          {routines.map(({ name, routine }, index) => (
            <div key={index}>
              <CalendarClockIcon size={17} aria-hidden="true" />
              <p>
                <strong>{name}</strong>
                <span>
                  {routine.title} ·{" "}
                  {routine.description ??
                    describeSchedule(routine.schedule, "UTC")}
                  {routine.weeks ? ` · ${routine.weeks} questions` : null}
                </span>
              </p>
            </div>
          ))}
          <p className={styles.fine}>
            Routines run automatically in your time zone and use your AI
            allowance. Pause or edit them in Activity.
          </p>
        </section>
      )}
    </section>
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
      ? `${gift.bots[0].name} is ready. `
      : gift.bots.length > 1
        ? "Your bots are ready. "
        : ""
  const until = (
    <time dateTime={claimed.endsAt.toISOString()}>
      {endDate.format(claimed.endsAt)}
    </time>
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
            Krafty Pro ends on {until}. Nothing to cancel.
          </>
        )}
      </p>
      <div className={styles.app}>
        <h2 className={styles.label}>Two steps to get going</h2>
        <ol className={styles.steps}>
          <li>
            <span className={styles.step} aria-hidden="true">
              1
            </span>
            <div>
              <strong>Get the Krafty app</strong>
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
              <GiftDownloads device={device} />
            </div>
          </li>
          <li>
            <span className={styles.step} aria-hidden="true">
              2
            </span>
            <div>
              <strong>Sign in to the same account</strong>
              <p className={styles.fine}>
                In the app, tap <strong>“I already have an account”</strong> and
                sign in
                {account?.email ? (
                  <>
                    {" "}
                    with <strong>{account.email}</strong>
                  </>
                ) : (
                  " with the same Krafty account"
                )}
                .
                {device !== "android" &&
                  " Used Apple? Choose the same Apple Account."}
              </p>
            </div>
          </li>
        </ol>
      </div>
      <Link href={web} className={styles.webLink}>
        Continue on the web
        <ArrowRightIcon size={18} aria-hidden="true" />
      </Link>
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
