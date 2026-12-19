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
  const example = examples[selected] ?? examples[0]
  return (
    <section className={styles.examples} aria-label="Try a sample task">
      {!example.icon && <h2>Try a sample task</h2>}
      {examples.length > 3 ? (
        <select
          aria-label="Choose a task"
          value={selected}
          onChange={(event) => setSelected(Number(event.target.value))}
        >
          {examples.map((item, i) => (
            <option key={i} value={i}>
              {i + 1}. {item.name} · {item.label}
            </option>
          ))}
        </select>
      ) : examples.length > 1 ? (
        <div className={styles.jobs} role="group" aria-label="Choose a task">
          {examples.map((item, i) => (
            <button
              key={i}
              type="button"
              aria-label={
                showNames ? `${item.label} with ${item.name}` : undefined
              }
              aria-pressed={selected === i}
              onClick={() => setSelected(i)}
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
      <SampleReply key={selected} bot={example} />
    </section>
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

function SampleReply({ bot }: { bot: Example }) {
  const [revised, setRevised] = useState(false)
  const prompt = revised ? `${bot.prompt} ${bot.followUp}.` : bot.prompt
  return (
    <div className={styles.preview}>
      <div aria-live="polite" aria-atomic="true">
        <p className={styles.prompt}>{prompt}</p>
        <div className={styles.author}>
          <ChatAvatar seed={bot.avatar} className="size-7" />
          <strong>{bot.name}</strong> · Sample reply
        </div>
        <p>{revised ? bot.revised : bot.reply}</p>
      </div>
      <div className={styles.controls}>
        <button type="button" onClick={() => setRevised(!revised)}>
          {revised ? (
            <Undo2 size={15} aria-hidden="true" />
          ) : (
            <ArrowUpRight size={15} aria-hidden="true" />
          )}
          {revised ? "Original prompt" : bot.followUp}
        </button>
        <CopyPrompt key={prompt} prompt={prompt} />
      </div>
    </div>
  )
}
