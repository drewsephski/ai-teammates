"use client"

import { useEffect, useRef, useState } from "react"
import type { CharacterState } from "./character-motion"
import { BotMark } from "./bot-mark"
import { demoAgents, type DemoAgent } from "./chat-demo-data"
import styles from "./chat-demo.module.css"

// Let the entire existing control wake its avatar, including keyboard focus.
// Standalone message portraits react directly without adding tab stops.
function useDemoReaction(reply: boolean) {
  const ref = useRef<HTMLSpanElement>(null)
  const [reaction, setReaction] = useState<CharacterState | undefined>(
    reply ? "happy" : undefined
  )
  useEffect(() => {
    const avatar = ref.current
    if (!avatar) return
    const target = avatar.closest("button") ?? avatar
    const hover = window.matchMedia("(hover: hover) and (pointer: fine)")
    let over = false
    let focused = false
    let timer: number | undefined
    const settle = () => {
      timer = undefined
      setReaction(over ? "playful" : focused ? "listening" : undefined)
    }
    const enter = (event: PointerEvent) => {
      if (event.pointerType === "touch" || !hover.matches) return
      over = true
      if (!timer) settle()
    }
    const leave = () => {
      over = false
      if (!timer) settle()
    }
    const focus = () => {
      focused = target.matches(":focus-visible")
      if (!timer) settle()
    }
    const blur = () => {
      focused = false
      if (!timer) settle()
    }
    const cheer = () => {
      window.clearTimeout(timer)
      setReaction("celebrate")
      timer = window.setTimeout(settle, 850)
    }
    if (reply) timer = window.setTimeout(settle, 750)
    const controller = new window.AbortController()
    const options = { signal: controller.signal }
    target.addEventListener("pointerenter", enter, options)
    target.addEventListener("pointerleave", leave, options)
    target.addEventListener("pointercancel", leave, options)
    target.addEventListener("focus", focus, options)
    target.addEventListener("blur", blur, options)
    target.addEventListener("click", cheer, options)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [reply])
  return { ref, reaction }
}

export function DemoAvatar({
  agent,
  size = 32,
  state = "idle",
  reply = false,
}: {
  agent: DemoAgent
  size?: number
  state?: CharacterState
  reply?: boolean
}) {
  const { ref, reaction } = useDemoReaction(reply)
  if (agent.group) {
    const memberSize = Math.round(size * 0.56)
    return (
      <span
        ref={ref}
        className={styles.groupAvatar}
        data-bot-id={agent.id}
        style={{ width: size, height: size }}
      >
        {[demoAgents[0], demoAgents[2], demoAgents[3]].map((member, index) => (
          <span
            key={member.id}
            style={{
              width: memberSize,
              height: memberSize,
              left:
                index === 0
                  ? (size - memberSize) / 2
                  : index === 1
                    ? 0
                    : size - memberSize,
              top: index === 0 ? 0 : size - memberSize,
              zIndex: index + 1,
            }}
          >
            <BotMark
              personality={member.id}
              compact="demo"
              color={member.color}
              shape={member.shape}
              state={reaction ?? state}
            />
          </span>
        ))}
      </span>
    )
  }
  return (
    <span
      ref={ref}
      className={styles.avatar}
      data-bot-id={agent.id}
      data-bot-color={agent.color}
      data-bot-shape={agent.shape}
      style={{ width: size, height: size }}
    >
      <BotMark
        color={agent.color}
        personality={agent.id}
        compact="demo"
        shape={agent.shape}
        state={reaction ?? state}
      />
      {agent.unread && <span className={styles.unread} />}
    </span>
  )
}
