import { useEffect, useId, useRef, useState, type ReactNode } from "react"
import { ArrowUpRight, Check, Copy, Undo2, type LucideIcon } from "lucide-react"
import { useReducedMotion } from "motion/react"

import { ChatAvatar } from "@/components/chat-avatar"
import type { AvatarState } from "@/lib/avatar-state"
import { giftExamples, type SampleBot } from "@/lib/gift-examples"
import type { GiftTask } from "@/lib/gift-role-examples"
import { GiftSampleCard } from "./gift-sample-cards"
import styles from "./gift-examples.module.css"

type Example = GiftTask &
  Pick<SampleBot, "name" | "avatar"> & { icon?: LucideIcon }

export function GiftBotExamples({ bots }: { bots: SampleBot[] }) {
  if (!bots.length) return null
  return (
    <GiftExamples
      examples={giftExamples(bots)}
      showNames={bots.length > 1}
      title={
        bots.length === 1
          ? `Try ${bots[0].name} before you claim`
          : "Try your bots before you claim"
      }
    />
  )
}

// The sample reply is in the page at once for tests and screen readers. Only
// its appearance waits a beat, while the author avatar shows it thinking.
function useReplyBeat() {
  const reduce = useReducedMotion()
  const [state, setState] = useState<AvatarState>("idle")
  const [beat, setBeat] = useState(0)
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])
  useEffect(() => {
    const pending = timers.current
    return () => pending.forEach(clearTimeout)
  }, [])
  function play() {
    timers.current.forEach(clearTimeout)
    setBeat((count) => count + 1)
    if (reduce) return
    setState("thinking")
    timers.current = [
      setTimeout(() => setState("complete"), 640),
      setTimeout(() => setState("idle"), 1500),
    ]
  }
  return { state, live: beat > 0, play }
}

export function GiftExamples({
  examples,
  showNames = false,
  title = "Try a sample task",
}: {
  examples: Example[]
  showNames?: boolean
  title?: ReactNode
}) {
  const [selected, setSelected] = useState(0)
  const [revised, setRevised] = useState(false)
  const reply = useReplyBeat()
  const heading = useId()
  const active = selected < examples.length ? selected : 0
  const example = examples[active]
  const prompt = revised
    ? `${example.prompt} ${example.followUp}.`
    : example.prompt
  function choose(index: number) {
    if (index === active) return
    setSelected(index)
    setRevised(false)
    reply.play()
  }
  function revise() {
    setRevised(!revised)
    reply.play()
  }
  const card = revised ? example.revisedCard : example.card
  const icons = !!example.icon
  return (
    <section
      className={styles.examples}
      aria-label={icons ? "Try a sample task" : undefined}
      aria-labelledby={icons ? undefined : heading}
    >
      {!icons && (
        <header>
          <h2 id={heading}>{title}</h2>
          <p>
            {examples.length > 4
              ? "Choose a task to see a sample reply."
              : examples.length > 1
                ? "Tap a task to see a sample reply."
                : "Here’s how a first chat could go."}
          </p>
        </header>
      )}
      {examples.length > 4 ? (
        <select
          aria-label="Choose a task"
          value={active}
          onChange={(event) => choose(Number(event.target.value))}
        >
          {examples.map((item, i) => (
            <option key={i} value={i}>
              {i + 1}. {item.name} · {item.label}
            </option>
          ))}
        </select>
      ) : examples.length > 1 ? (
        <div className={styles.jobs} role="group" aria-label="Choose a task">
          <span
            className={styles.thumb}
            aria-hidden="true"
            style={{
              width: `calc((100% - 8px) / ${examples.length})`,
              transform: `translateX(${active * 100}%)`,
            }}
          />
          {examples.map((item, i) => (
            <button
              key={i}
              type="button"
              aria-label={
                showNames ? `${item.label} with ${item.name}` : undefined
              }
              aria-pressed={active === i}
              onClick={() => choose(i)}
            >
              {item.icon ? (
                <item.icon size={20} aria-hidden="true" />
              ) : (
                <ChatAvatar seed={item.avatar} className="size-6" interactive />
              )}
              <span>{item.label}</span>
              {showNames && <small>{item.name}</small>}
            </button>
          ))}
        </div>
      ) : null}
      <div className={styles.preview}>
        <div className={styles.exchange} aria-live="polite" aria-atomic="true">
          <div
            key={`${active}-${revised}`}
            className={styles.messages}
            data-live={reply.live || undefined}
          >
            <p className={styles.prompt}>{prompt}</p>
            <div className={styles.author}>
              <ChatAvatar
                seed={example.avatar}
                className="size-7"
                state={reply.state}
                identity={example.name}
              />
              <strong>{example.name}</strong> · Sample reply
            </div>
            <span className={styles.typing} aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            <p className={styles.reply}>
              {revised ? example.revised : example.reply}
            </p>
            {!revised && example.quiz && (
              <div className={styles.cardSlot}>
                <SampleQuiz quiz={example.quiz} />
              </div>
            )}
            {card && (
              <div className={styles.cardSlot}>
                <GiftSampleCard card={card} name={example.name} />
              </div>
            )}
          </div>
        </div>
        <div className={styles.controls}>
          <button type="button" className={styles.followUp} onClick={revise}>
            {revised ? (
              <Undo2 size={15} aria-hidden="true" />
            ) : (
              <ArrowUpRight size={15} aria-hidden="true" />
            )}
            {revised ? "Original prompt" : example.followUp}
          </button>
          <CopyPrompt key={`${active}-${prompt}`} prompt={prompt} />
        </div>
      </div>
    </section>
  )
}

function SampleQuiz({ quiz }: { quiz: NonNullable<GiftTask["quiz"]> }) {
  const [answer, setAnswer] = useState<number>()
  return (
    <fieldset className={styles.quiz}>
      <legend>{quiz.question}</legend>
      {quiz.options.map(({ text, correct }, index) => (
        <button
          key={text}
          type="button"
          aria-pressed={answer === index}
          onClick={() => setAnswer(index)}
        >
          {text}
          {answer !== undefined && correct && (
            <Check size={18} aria-hidden="true" />
          )}
        </button>
      ))}
      {answer !== undefined && (
        <p role="status">{quiz.options[answer].feedback}</p>
      )}
    </fieldset>
  )
}

function CopyPrompt({ prompt }: { prompt: string }) {
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle")

  async function copy() {
    try {
      await navigator.clipboard.writeText(prompt)
      setStatus("copied")
    } catch {
      setStatus("failed")
    }
  }

  return (
    <>
      <button type="button" className={styles.copy} onClick={copy}>
        {status === "copied" ? (
          <Check size={15} aria-hidden="true" />
        ) : (
          <Copy size={15} aria-hidden="true" />
        )}
        <span aria-live="polite">
          {status === "copied" ? "Copied" : "Copy prompt"}
        </span>
      </button>
      {status === "failed" && (
        <p role="alert">Select the prompt above to copy it manually.</p>
      )}
    </>
  )
}
