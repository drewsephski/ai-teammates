import { DESKTOP_CLOSE } from "@/lib/sandbox-policy"

export type DesktopStatus =
  | "idle"
  | "checking"
  | "check-failed"
  | "connecting"
  | "connected"
  | "disconnected"
  | "paused"
  | "pausing"
  | "missing"
  // The computer time is used up
  | "exhausted"
  // The session ended on the server (paused or replaced): reconnect by hand
  | "ended"
  // Computers are busy, or another operation holds this one
  | "unavailable"

// A dropped viewer can leave a live, metered computer behind.
export function desktopCloseAction(
  status: DesktopStatus,
  availability: "none" | "paused" | "running"
) {
  if (
    status === "paused" ||
    status === "missing" ||
    (status === "idle" && availability !== "running")
  )
    return "close"
  return "pause"
}

// At or below this many seconds left, even a paid account sees the clock
export const LOW_TIME_SECONDS = 5 * 60

// 272 -> "4:32"
export function formatClock(totalSeconds: number) {
  const seconds = Math.max(0, Math.floor(totalSeconds))
  const minutes = Math.floor(seconds / 60)
  return `${minutes}:${String(seconds % 60).padStart(2, "0")}`
}

// The free allowance is a few minutes a month, so the clock is always there; a
// paid account sees it only when the period's time is nearly gone.
export function showComputerClock(
  tier: "free" | "paid" | null,
  remainingSeconds: number | null
) {
  if (tier === null || remainingSeconds === null) return false
  return tier === "free" || remainingSeconds <= LOW_TIME_SECONDS
}

// What a closed screen connection means. Anything else is a dropped connection
// the person can retry.
export function desktopCloseKind(code?: number) {
  if (code === DESKTOP_CLOSE.usageLimit.code) return "exhausted" as const
  if (code === DESKTOP_CLOSE.sessionEnded.code) return "ended" as const
  if (code === DESKTOP_CLOSE.paused.code) return "paused" as const
  if (code === DESKTOP_CLOSE.computersBusy.code) return "busy" as const
  return "dropped" as const
}
