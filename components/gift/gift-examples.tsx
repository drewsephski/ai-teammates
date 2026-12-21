import { useState } from "react"
import { ArrowUpRight, Check, Copy, Undo2, type LucideIcon } from "lucide-react"

import { ChatAvatar } from "@/components/chat-avatar"
import { giftExamples, type SampleBot } from "@/lib/gift-examples"
import type { GiftTask } from "@/lib/gift-role-examples"
import styles from "./gift-examples.module.css"

type Example = GiftTask &
  Pick<SampleBot, "name" | "avatar"> & { icon?: LucideIcon }

export function GiftBotExamples({ bots }: { bots: SampleBot[] }) {
  if (!bots.length) return null
  return (
    <GiftExamples examples={giftExamples(bots)} showNames={bots.length > 1} />
  )
}

export function GiftExamples({
  examples,
  showNames = false,
}: {
  examples: Example[]
  showNames?: boolean
}) {
  const [selected, setSelected] = useState(0)
  const [revised, setRevised] = useState(false)
  const active = selected < examples.length ? selected : 0
  const example = examples[active]
  const prompt = revised
    ? `${example.prompt} ${example.followUp}.`
    : example.prompt
  function choose(index: number) {
    if (index === active) return
    setSelected(index)
    setRevised(false)
  }
  return (
    <section className={styles.examples} aria-label="Try a sample task">
      {!example.icon && <h2>Try a sample task</h2>}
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
                <ChatAvatar seed={item.avatar} className="size-6" />
              )}
              <span>{item.label}</span>
              {showNames && <small>{item.name}</small>}
            </button>
          ))}
        </div>
      ) : null}
      <div className={styles.preview}>
        <div className={styles.exchange} aria-live="polite" aria-atomic="true">
          <div key={`${active}-${revised}`} className={styles.messages}>
            <p className={styles.prompt}>{prompt}</p>
            <div className={styles.author}>
              <ChatAvatar seed={example.avatar} className="size-7" />
              <strong>{example.name}</strong> · Sample reply
            </div>
            <p>{revised ? example.revised : example.reply}</p>
            {!revised && example.quiz && <SampleQuiz quiz={example.quiz} />}
          </div>
        </div>
        <div className={styles.controls}>
          <button type="button" onClick={() => setRevised(!revised)}>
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
      <button type="button" onClick={copy}>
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
