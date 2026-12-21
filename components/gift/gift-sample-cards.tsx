import { lazy, Suspense, useEffect, useState } from "react"
import {
  ArrowUpRightIcon,
  CheckIcon,
  GlobeIcon,
  LoaderCircleIcon,
  MonitorIcon,
  SearchIcon,
  ShieldCheckIcon,
} from "lucide-react"
import { useReducedMotion } from "motion/react"

import type { EmailDraft } from "@/lib/email-draft"
import type { GiftCard } from "@/lib/gift-role-examples"
import styles from "./gift-examples.module.css"

// The real chat card, loaded only when a sample shows an email.
const EmailDraftCard = lazy(async () => ({
  default: (await import("@/components/email-draft-card")).EmailDraftCard,
}))

const pause = () => new Promise<void>((done) => setTimeout(done, 650))

export function GiftSampleCard({
  card,
  name,
}: {
  card: GiftCard
  name: string
}) {
  if (card.kind === "sources") return <SourcesCard card={card} />
  if (card.kind === "email") return <EmailCard card={card} />
  return <ComputerCard card={card} name={name} />
}

function SourcesCard({
  card,
}: {
  card: Extract<GiftCard, { kind: "sources" }>
}) {
  return (
    <div className={styles.card}>
      <p className={styles.cardHead}>
        <SearchIcon size={14} aria-hidden="true" /> Searched web ·{" "}
        {card.sources.length} sources
      </p>
      <ul className={styles.sources}>
        {card.sources.map((source) => (
          <li key={source.url}>
            <a href={source.url} target="_blank" rel="noopener noreferrer">
              <GlobeIcon size={16} aria-hidden="true" />
              <span>
                <strong>{source.title}</strong>
                <small>{source.note}</small>
              </span>
              <ArrowUpRightIcon size={15} aria-hidden="true" />
            </a>
          </li>
        ))}
      </ul>
      <p className={styles.cardNote}>
        Real store pages. Open one to see today’s price.
      </p>
    </div>
  )
}

function EmailCard({ card }: { card: Extract<GiftCard, { kind: "email" }> }) {
  const [state, setState] = useState("pending")
  const [draft, setDraft] = useState<EmailDraft>(() => ({
    to: card.to,
    cc: "",
    bcc: "",
    subject: card.subject,
    body: card.body,
    inReplyTo: card.inReplyTo,
    revision: 0,
    editable: ["to", "subject", "body"],
  }))
  return (
    <div className={`dark ${styles.emailCard}`}>
      <Suspense fallback={<div className={styles.emailFallback} />}>
        <EmailDraftCard
          draft={draft}
          state={state}
          onAction={async (input) => {
            if (input.action === "send") setState("running")
            await pause()
            const next =
              input.action === "discard"
                ? draft
                : { ...draft, ...input.content, revision: draft.revision + 1 }
            setDraft(next)
            if (input.action !== "save")
              setState(input.action === "send" ? "executed" : "denied")
            return { draft: next, woke: true }
          }}
        />
      </Suspense>
      <p className={styles.cardNote} role="status">
        {state === "executed"
          ? "That’s how sending looks. This sample didn’t email anyone."
          : state === "denied"
            ? "Discarded. Nothing was sent."
            : "This is the real email card. In the sample, Send doesn’t email anyone."}
      </p>
    </div>
  )
}

const steps = [
  ["Opening page", "Opened page"],
  ["Filling in fields", "Filled in fields"],
  ["Clicking Search", "Clicked Search"],
  ["Reading screen", "Read screen"],
] as const

function ComputerCard({
  card,
  name,
}: {
  card: Extract<GiftCard, { kind: "computer" }>
  name: string
}) {
  const reduce = useReducedMotion()
  const [played, setPlayed] = useState(0)
  const [decision, setDecision] = useState<"approved" | "declined">()
  // Each step lands after a beat, like the bot's computer in a real chat.
  useEffect(() => {
    if (reduce) return
    const timers = steps.map((_, index) =>
      setTimeout(() => setPlayed(index + 1), 900 + index * 850)
    )
    return () => timers.forEach(clearTimeout)
  }, [reduce])
  const step = reduce ? steps.length : played
  const done = step >= steps.length
  return (
    <div className={styles.card}>
      <p className={styles.cardHead}>
        <MonitorIcon size={14} aria-hidden="true" /> {name}’s computer
      </p>
      <div className={styles.screen} data-step={step}>
        <div className={styles.browserBar} aria-hidden="true">
          <i />
          <i />
          <i />
          <span>{step ? "Travel site · flights" : "New tab"}</span>
        </div>
        <div className={styles.page}>
          {card.fields.map((field, index) => (
            <span
              key={field}
              className={styles.field}
              data-filled={
                step >= 2 || (step === 1 && index === 0) || undefined
              }
            >
              {step >= 2 || (step === 1 && index === 0) ? field : ""}
            </span>
          ))}
          <span
            className={styles.searchButton}
            data-pressed={step === 3 || undefined}
          >
            Search
          </span>
          {step >= 3 && (
            <ol className={styles.flights} aria-label="Fares, lowest first">
              {card.results.map((flight) => (
                <li
                  key={flight.label}
                  data-pick={(done && flight.pick) || undefined}
                >
                  <span>
                    {flight.label}
                    <small>{flight.detail}</small>
                  </span>
                  <strong>{flight.price}</strong>
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>
      <ol className={styles.steps}>
        {steps.map(([doing, did], index) =>
          index <= step ? (
            <li key={did} data-done={index < step || undefined}>
              {index < step ? (
                <CheckIcon size={13} aria-hidden="true" />
              ) : (
                <LoaderCircleIcon size={13} aria-hidden="true" />
              )}
              {index < step ? did : doing}
            </li>
          ) : null
        )}
      </ol>
      {done && (
        <div className={styles.hold}>
          <p>
            <ShieldCheckIcon size={16} aria-hidden="true" />
            <span>
              <strong>{card.hold}</strong>
              <small>
                {decision === "approved"
                  ? "Approved. This sample didn’t book anything."
                  : decision === "declined"
                    ? "Declined. Nothing was booked."
                    : "Needs your approval"}
              </small>
            </span>
          </p>
          {!decision && (
            <div>
              <button type="button" onClick={() => setDecision("declined")}>
                Decline
              </button>
              <button type="button" onClick={() => setDecision("approved")}>
                Approve
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
