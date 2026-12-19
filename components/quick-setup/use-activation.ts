"use client"

import { useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { useConnectApp, type ConnectAppAction } from "@/hooks/use-connect-app"
import { useAppConnectionResult } from "@/hooks/app-connection-channel"
import { toast } from "@/components/ui/toast"
import type { QuickSetupInput } from "@/lib/quick-setup-input"
import type { SetupApp } from "@/lib/quick-setup"
import type { SetupResult } from "@/services/quick-setup"
import { trackSetup } from "./events"

export type RunSetup = (input: QuickSetupInput) => Promise<SetupResult>
type Pending = { input: QuickSetupInput; queue: SetupApp[] }
type Attempt = {
  state?: string
  accountId: string
  url: string
  popup: Window | null
}

// Each new tab needs a user gesture. Only reserve the first one on Run it
// now, then let the person advance or defer each remaining sign-in.
export function useActivation(run: RunSetup, connect?: ConnectAppAction) {
  const router = useRouter()
  const { start, connecting } = useConnectApp({ connect })
  const [pending, setPending] = useState<Pending>()
  const [attempt, setAttempt] = useState<Attempt>()
  const [error, setError] = useState("")
  const locked = useRef(false)

  async function save(input: QuickSetupInput) {
    if (locked.current) return
    locked.current = true
    setError("")
    try {
      const result = await run(input)
      if (!result.ok) {
        setError(
          {
            plan: "Choose a plan to use bots.",
            bots: "You’ve reached your bot limit.",
            usage: "You’ve used your AI allowance for now.",
          }[result.reason]
        )
        setPending(undefined)
        return
      }
      for (const title of result.warnings) toast.add({ type: "error", title })
      router.push(`/chats/${encodeURIComponent(result.chatId)}`)
      return
    } catch {
      setError("Couldn’t finish setup. Try again with the same bot.")
    } finally {
      locked.current = false
    }
  }

  function advance(current: Pending, connected: boolean) {
    const [app, ...queue] = current.queue
    if (connected) trackSetup("app_connected", { app: app.slug })
    else
      toast.add({
        type: "info",
        title: `${app.name} · Connect later`,
        description: "You can connect this app in chat.",
      })
    setAttempt(undefined)
    setPending({ ...current, queue })
    if (!queue.length) void save(current.input)
  }

  async function begin(current: Pending) {
    if (locked.current) return
    setError("")
    setPending(current)
    if (!current.queue.length) {
      await save(current.input)
      return
    }
    locked.current = true
    const result = await start(current.queue[0].slug)
    locked.current = false
    if (result) setAttempt(result)
    else advance(current, false)
  }
  const settling = useRef<string | undefined>(undefined)
  function settle(connected: boolean) {
    if (!attempt || !pending || settling.current === attempt.accountId) return
    settling.current = attempt.accountId
    advance(pending, connected)
  }
  useAppConnectionResult(`setup:${attempt?.state}`, (_, result) => {
    if (!attempt) return
    settle(result.connected)
    attempt.popup?.close()
  })
  useEffect(() => {
    if (!attempt?.popup) return
    const timer = setInterval(() => {
      if (attempt.popup?.closed) settle(false)
    }, 1000)
    return () => clearInterval(timer)
  })
  return {
    pending,
    attempt,
    connecting,
    error,
    begin,
    defer: () => {
      if (attempt) settle(false)
      else if (pending) advance(pending, false)
    },
  }
}
