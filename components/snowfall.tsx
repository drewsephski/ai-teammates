"use client"

import { useEffect, useState } from "react"
import { SnowflakeIcon } from "lucide-react"
import { motion, useReducedMotion } from "motion/react"

import { Button } from "@/components/ui/button"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import { createBooleanPreference } from "@/lib/boolean-preference"

const { useValue: useSnow, set: setSnow } =
  createBooleanPreference("krafty-snow")

export function SnowToggle({ className }: { className?: string }) {
  const enabled = useSnow()
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            variant={enabled ? "default" : "ghost"}
            size="icon"
            className={cn(
              !enabled && "bg-sidebar-accent/50 text-muted-foreground",
              className
            )}
            aria-label="Let it snow"
            aria-pressed={enabled}
            onClick={() => setSnow(!enabled)}
          >
            <SnowflakeIcon className="size-5" />
          </Button>
        }
      />
      <TooltipContent side="bottom">
        {enabled ? "Stop snow" : "Let it snow"}
      </TooltipContent>
    </Tooltip>
  )
}

// Mount outside the sidebar so closing its mobile sheet keeps the snow running.
export function Snowfall({ className }: { className?: string }) {
  const enabled = useSnow()
  return enabled ? <SnowField className={className} /> : null
}

const maxFlakes = 84

function createFlakes() {
  return Array.from({ length: maxFlakes }, (_, index) => {
    const crystal = index % 9 === 0
    const depth = Math.random()
    const size = Math.round(crystal ? 16 + depth * 9 : 2 + depth * 6)
    const duration = 26 - depth * 13
    const drift = 8 + Math.random() * 18
    const spin = Math.random() < 0.5 ? -360 : 360
    return {
      crystal,
      size,
      left: `${2 + Math.random() * 96}%`,
      opacity: crystal ? 0.85 : 0.4 + depth * 0.5,
      // Rotate around a small offset for a gentle sway during the descent.
      transform: [
        `translateY(-64px) rotate(0deg) translateX(${drift}px)`,
        `translateY(calc(100dvh + 64px)) rotate(${spin}deg) translateX(${drift}px)`,
      ],
      duration,
      delay: -Math.random() * duration,
    }
  })
}

function flakeCount() {
  if (document.hidden) return 0
  return Math.min(
    maxFlakes,
    Math.max(16, Math.round((window.innerWidth * window.innerHeight) / 22000))
  )
}

function SnowField({ className }: { className?: string }) {
  const [flakes] = useState(createFlakes)
  const [count, setCount] = useState(flakeCount)
  const [still, setStill] = useState(useReducedMotion())

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)")
    const syncMotion = () => setStill(media.matches)
    const syncCount = () => setCount(flakeCount())
    media.addEventListener("change", syncMotion)
    document.addEventListener("visibilitychange", syncCount)
    window.addEventListener("resize", syncCount)
    return () => {
      media.removeEventListener("change", syncMotion)
      document.removeEventListener("visibilitychange", syncCount)
      window.removeEventListener("resize", syncCount)
    }
  }, [])

  // With reduced motion, leave a light dusting along the top edge.
  const visible = flakes.slice(0, still ? Math.ceil(count / 2) : count)
  return (
    <div
      data-slot="snowfall"
      aria-hidden="true"
      className={cn(
        "pointer-events-none absolute inset-0 -z-10 overflow-hidden text-muted-foreground opacity-35 select-none dark:text-foreground dark:opacity-50",
        className
      )}
    >
      {visible.map((flake, index) => (
        <motion.span
          key={index}
          className="absolute top-0 origin-top rounded-full empty:bg-current"
          style={{
            left: flake.left,
            opacity: flake.opacity,
            width: flake.size,
            height: flake.size,
          }}
          initial={still ? false : { transform: flake.transform[0] }}
          animate={
            still
              ? { transform: "translate(-50%, 2px) scale(0.65)" }
              : { transform: flake.transform }
          }
          transition={
            still
              ? { duration: 0 }
              : {
                  duration: flake.duration,
                  delay: flake.delay,
                  ease: "linear",
                  repeat: Infinity,
                }
          }
        >
          {flake.crystal && (
            <SnowflakeIcon className="size-full" strokeWidth={1.6} />
          )}
        </motion.span>
      ))}
    </div>
  )
}
