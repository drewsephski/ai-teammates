"use client"

import { useState } from "react"
import Link from "next/link"
import {
  ArrowUpRight,
  Check,
  Copy,
  Headphones,
  Mail,
  MapIcon,
  RotateCcw,
  Undo2,
} from "lucide-react"

import { ChatAvatar } from "@/components/chat-avatar"
import { GiftDownloads } from "./gift-downloads"
import { GiftLetter, GiftStage } from "./gift-stage"
import demo from "./gift-demo.module.css"
import styles from "./gift-stage.module.css"

const crew = [
  {
    name: "Pip",
    avatar: "blob:cloud:4",
    icon: MapIcon,
    job: "Plan a trip",
    prompt: "Plan a car-free afternoon in Chicago with my kids.",
    reply:
      "Start at the Bean, cross the footbridge to the playground at Maggie Daley Park, then walk to the lake for a picnic.",
    followUp: "Plan for rain",
    revised:
      "Take the bus to Navy Pier for a dry afternoon. Build a fort at Chicago Children’s Museum, then grab pizza without leaving the pier.",
  },
  {
    name: "Scout",
    avatar: "blob:blob:5",
    icon: Headphones,
    job: "Find a deal",
    prompt:
      "Find the best price on new Sony WH-1000XM5 headphones, including shipping.",
    reply:
      "The $249 pair with free shipping wins. The $239 listing adds $18 for delivery, so you’d pay $8 more.",
    followUp: "Track the price daily",
    revised:
      "I’d check prices every morning and send you a link in chat if the total drops below $249. I’d leave the purchase to you.",
  },
  {
    name: "Kit",
    avatar: "blob:pebble:3",
    icon: Mail,
    job: "Sort email",
    prompt:
      "Look through my unread Gmail and tell me what needs a reply today.",
    reply:
      "Maya needs a headcount for Saturday’s dinner by 4 pm. The other messages are receipts and newsletters.",
    followUp: "Draft a reply for two",
    revised:
      "“Hey Maya, count us in for Saturday. There’ll be two of us. Can we bring dessert?”",
  },
]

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
        <span role="status">
          {status === "copied" ? "Copied" : "Copy prompt"}
        </span>
      </button>
      {status === "failed" && (
        <p role="alert">Select the prompt above to copy it manually.</p>
      )}
    </>
  )
}

function DemoJobs() {
  const [bot, setBot] = useState(crew[0])
  const [revised, setRevised] = useState(false)
  const prompt = revised ? `${bot.prompt} ${bot.followUp}.` : bot.prompt

  return (
    <section className={demo.examples} aria-label="Try a sample task">
      <div className={demo.jobs} role="group" aria-label="Choose a task">
        {crew.map((member) => (
          <button
            key={member.name}
            type="button"
            aria-pressed={member === bot}
            onClick={() => {
              setBot(member)
              setRevised(false)
            }}
          >
            <member.icon size={20} aria-hidden="true" />
            {member.job}
          </button>
        ))}
      </div>
      <div className={demo.preview}>
        <div aria-live="polite" aria-atomic="true">
          <p className={demo.prompt}>{prompt}</p>
          <div className={demo.author}>
            <ChatAvatar seed={bot.avatar} className="size-7" />
            <strong>{bot.name}</strong> · Sample reply
          </div>
          <p>{revised ? bot.revised : bot.reply}</p>
        </div>
        <div className={demo.controls}>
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
    </section>
  )
}

export function GiftDemo() {
  return (
    <GiftStage recipientName="you" senderName="Drew" demo>
      {(rewrap) => (
        <GiftLetter
          bots={crew}
          title={
            <>
              Meet your <em>crew.</em>
            </>
          }
          message="I wanted to give you a little time back. What would you like to hand off first?"
          senderName="Drew"
        >
          <DemoJobs />
          <p className={styles.disclaimer}>
            Sample tasks only. There’s nothing to claim.
          </p>
          <GiftDownloads />
          <div className={styles.links}>
            <button type="button" onClick={rewrap}>
              <RotateCcw size={15} aria-hidden="true" /> Wrap it back up
            </button>
            <Link href="/" prefetch={false}>
              Explore Krafty <ArrowUpRight size={16} aria-hidden="true" />
            </Link>
          </div>
        </GiftLetter>
      )}
    </GiftStage>
  )
}
