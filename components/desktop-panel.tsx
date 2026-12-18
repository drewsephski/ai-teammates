"use client"

import * as React from "react"
import type RFB from "@novnc/novnc"
import * as Sentry from "@sentry/nextjs"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { EllipsisIcon, MaximizeIcon, MonitorIcon } from "lucide-react"

import {
  getComputerInUse,
  getComputerStatus,
  getComputerTime,
  getDesktopUrl,
  pauseDesktop,
  resetDesktop,
  setComputerControl,
} from "@/actions/chat"
import {
  desktopCloseKind,
  formatClock,
  showComputerClock,
} from "@/components/computer-status"
import { DesktopResetDialog } from "@/components/desktop-reset-dialog"
import { useComputerResume } from "@/components/computer-resume-provider"
import { AspectRatio } from "@/components/ui/aspect-ratio"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { ResizableHandle, ResizablePanel } from "@/components/ui/resizable"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { useIsMobile } from "@/hooks/use-mobile"
import {
  applyDesktopInputAccess,
  clampClipboardText,
  computerBarLabel,
  computerStartLabel,
  sessionCloseRetry,
  type ComputerControl,
  type ComputerControlAction,
} from "@/lib/computer-control-policy"
import {
  COMPUTERS_BUSY_ERROR,
  computerTimeUsedUpMessage,
} from "@/lib/sandbox-policy"

type DesktopStatus =
  | "idle"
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

// What the last attempt to open the computer said, when it said no
type ResetResult = Awaited<ReturnType<typeof resetDesktop>>

type ComputerTime = {
  tier: "free" | "paid"
  remainingSeconds: number
  // When the server reported it, to count down from
  at: number
}

type DesktopPanelContextValue = {
  open: boolean
  openForLogin: (questionId: string) => Promise<void>
  finishLogin: (questionId: string) => Promise<boolean>
  fullscreen: boolean
  setFullscreen: (open: boolean) => void
  toggle: () => void
  close: () => void
  status: DesktopStatus
  // The server's reason when the computer couldn't be opened
  notice: string | null
  // The account's computer time, from the server
  time: ComputerTime | null
  // The bot currently working on the shared computer, from the last connect
  inUseBy: { botId: string; name: string } | null
  control: ComputerControl | null
  availability: "none" | "paused" | "running"
  // Text the remote computer copied, when the browser blocked the write
  copyText: string | null
  connect: () => void
  takeControl: () => void
  handBack: () => void
  resumeTask: () => void
  pasteClipboard: () => void
  dismissCopy: () => void
  pause: () => void
  reset: () => Promise<ResetResult>
  // Moves the one live screen into the given element
  attachScreen: (slot: HTMLElement) => void
  // Whether the screen takes mouse and keyboard input or is only watched
  setInteractive: (interactive: boolean) => void
}

const DesktopPanelContext =
  React.createContext<DesktopPanelContextValue | null>(null)

export function useOptionalDesktopPanel() {
  return React.useContext(DesktopPanelContext)
}

function useDesktopPanel() {
  const context = React.useContext(DesktopPanelContext)
  if (!context) {
    throw new Error(
      "useDesktopPanel must be used within a DesktopPanelProvider."
    )
  }
  return context
}

function DesktopPanelProvider({
  chatId,
  children,
}: {
  chatId: string
  children: React.ReactNode
}) {
  const router = useRouter()
  const resumeChannel = useComputerResume()
  const [open, setOpen] = React.useState(false)
  const [fullscreen, setFullscreen] = React.useState(false)
  const [status, setStatus] = React.useState<DesktopStatus>("idle")
  const [inUseBy, setInUseBy] = React.useState<{
    botId: string
    name: string
  } | null>(null)
  const [notice, setNotice] = React.useState<string | null>(null)
  const [time, setTime] = React.useState<ComputerTime | null>(null)
  const [control, setControl] = React.useState<ComputerControl | null>(null)
  const [availability, setAvailability] = React.useState<
    "none" | "paused" | "running"
  >("none")
  const [copyText, setCopyText] = React.useState<string | null>(null)

  const refreshTime = React.useCallback(() => {
    getComputerTime().then(
      ({ tier, remainingSeconds }) =>
        setTime({ tier, remainingSeconds, at: Date.now() }),
      () => {}
    )
  }, [])

  // The VNC client draws into this element. It is never rendered by React, so
  // it can be moved between the panel and the dialog without reconnecting.
  const screenRef = React.useRef<HTMLDivElement | null>(null)
  const rfbRef = React.useRef<RFB | null>(null)
  const viewerId = React.useRef<string | undefined>(undefined)
  const loginHandoff = React.useRef<{
    questionId: string
    leaseId: string
    viewerId?: string
  } | null>(null)
  const finishingLogin = React.useRef(false)
  const interactiveRef = React.useRef(false)
  const connectedRef = React.useRef(false)
  const clipboardEpoch = React.useRef(0)
  const controlRequest = React.useRef(0)
  const controlPending = React.useRef<ComputerControlAction | null>(null)
  // Only the latest connection attempt may report its status
  const attemptRef = React.useRef(0)
  const toggleRequestRef = React.useRef(0)
  // One automatic reconnect per 4410, then the person uses Reconnect.
  // A manual pause has its own close code and does not reconnect.
  const endedRetryRef = React.useRef(false)
  const pausedByPersonRef = React.useRef(false)
  const connectRef = React.useRef<(() => Promise<void>) | null>(null)

  const getScreen = React.useCallback(() => {
    if (!screenRef.current) {
      screenRef.current = document.createElement("div")
      screenRef.current.className = "size-full"
    }
    return screenRef.current
  }, [])

  const setInteractive = React.useCallback((interactive: boolean) => {
    if (!interactive) {
      clipboardEpoch.current++
      setCopyText(null)
    }
    interactiveRef.current = interactive
    const rfb = rfbRef.current
    if (rfb) applyDesktopInputAccess(rfb, interactive)
  }, [])

  const changeControl = React.useCallback(
    async (action: "take" | "release" | "resume", loginLeaseId?: string) => {
      if (
        !connectedRef.current ||
        !rfbRef.current ||
        document.hidden ||
        controlPending.current
      )
        return
      const leaseId = action === "take" ? loginLeaseId : control?.leaseId
      if (action !== "take" && !leaseId) return
      const request = ++controlRequest.current
      controlPending.current = action
      if (action !== "take") setInteractive(false)
      try {
        const result = await setComputerControl(chatId, action, {
          viewerId: action === "take" ? viewerId.current : undefined,
          leaseId,
        })
        if (result.ok && result.resumed) {
          resumeChannel?.publish(result.resumed)
          if (
            result.resumed.chatId !== chatId &&
            request === controlRequest.current &&
            connectedRef.current
          )
            router.push(`/chats/${encodeURIComponent(result.resumed.chatId)}`)
        }
        if (request !== controlRequest.current || !connectedRef.current) return
        if (!result.ok) {
          toast.add({
            type: "error",
            title: "Couldn't change computer control",
            description: result.message,
          })
          return
        }
        setInteractive(result.control.owner === "you")
        setControl(result.control)
        if (
          action === "take" &&
          result.control.owner === "you" &&
          !document.hidden
        )
          rfbRef.current?.focus()
      } catch {
        if (request === controlRequest.current) {
          toast.add({
            type: "error",
            title: "Couldn't change computer control",
            description: "Try again.",
          })
        }
      } finally {
        if (request === controlRequest.current) controlPending.current = null
      }
    },
    [chatId, control?.leaseId, setInteractive, resumeChannel, router]
  )

  const connect = React.useCallback(
    async (takeOnConnect = false) => {
      const attempt = ++attemptRef.current
      controlRequest.current++
      controlPending.current = null
      connectedRef.current = false
      viewerId.current = undefined
      setInteractive(false)
      rfbRef.current?.disconnect()
      rfbRef.current = null
      setStatus("connecting")
      const startedAt = Date.now()

      try {
        const [connection, { default: RFB }] = await Promise.all([
          getDesktopUrl(chatId),
          import("@novnc/novnc"),
        ])
        if (attempt !== attemptRef.current) return
        if (!connection.ok) {
          // Expected outcomes arrive as data: production hides error text
          setInUseBy(null)
          setNotice(connection.message)
          setStatus(connection.reason === "usage" ? "exhausted" : "unavailable")
          if (connection.reason === "usage") refreshTime()
          return
        }
        if (connection.missing) {
          setInUseBy(null)
          setStatus("missing")
          return
        }
        setInUseBy(connection.inUseBy)
        setControl(connection.control)

        const address = new URL(connection.url, window.location.origin)
        address.protocol = address.protocol === "https:" ? "wss:" : "ws:"
        // Our own socket, so the close code tells a spent allowance from a drop
        const socket = new WebSocket(address.toString())
        let closeCode: number | undefined
        socket.addEventListener("close", (event) => {
          closeCode = event.code
        })
        const rfb = new RFB(getScreen(), socket)
        rfb.scaleViewport = true
        rfb.background = "transparent"
        rfb.viewOnly = true
        rfb.addEventListener("clipboard", (event: Event) => {
          // Only while this viewer may type. A bot's copy stays on the computer.
          if (
            !interactiveRef.current ||
            rfbRef.current !== rfb ||
            document.hidden
          )
            return
          const epoch = clipboardEpoch.current
          const text = clampClipboardText(
            (event as CustomEvent<{ text: string }>).detail?.text ?? ""
          )
          if (!text) return
          // Never log the text. Fall back to a button when the write is blocked.
          void navigator.clipboard.writeText(text).then(
            () => {
              if (epoch === clipboardEpoch.current) setCopyText(null)
            },
            () => {
              if (epoch === clipboardEpoch.current) setCopyText(text)
            }
          )
        })
        rfb.addEventListener("connect", () => {
          if (attempt !== attemptRef.current || connectedRef.current) return
          connectedRef.current = true
          viewerId.current = connection.viewerId
          setInteractive(connection.control.owner === "you")
          setNotice(null)
          setStatus("connected")
          refreshTime()
          Sentry.logger.info("Desktop connected", {
            "chat.id": chatId,
            "desktop.connect_ms": Date.now() - startedAt,
          })
          const handoff = loginHandoff.current
          if (takeOnConnect && handoff && !document.hidden) {
            handoff.viewerId = connection.viewerId
            void changeControl("take", handoff.leaseId)
          }
        })
        rfb.addEventListener("disconnect", (event) => {
          if (attempt !== attemptRef.current) return
          rfbRef.current = null
          connectedRef.current = false
          viewerId.current = undefined
          controlRequest.current++
          controlPending.current = null
          setInteractive(false)
          setControl(null)
          const kind = desktopCloseKind(closeCode)
          if (kind === "exhausted") {
            setNotice(null)
            setStatus("exhausted")
            refreshTime()
          } else if (kind === "paused") {
            setNotice(null)
            setAvailability("paused")
            setStatus("paused")
          } else if (
            sessionCloseRetry(
              closeCode,
              endedRetryRef.current,
              pausedByPersonRef.current
            ) === "reconnect"
          ) {
            endedRetryRef.current = true
            setNotice("Reconnecting")
            void connectRef.current?.()
          } else if (kind === "ended") {
            setNotice(null)
            setStatus("ended")
          } else if (kind === "busy") {
            setNotice(COMPUTERS_BUSY_ERROR)
            setStatus("unavailable")
          } else {
            setStatus("disconnected")
          }
          // Unclean is the connection dropping, or never opening at all
          if (kind === "dropped" && !event.detail.clean) {
            Sentry.logger.warn("Desktop connection lost", { "chat.id": chatId })
          }
        })
        rfbRef.current = rfb
      } catch (error) {
        if (attempt !== attemptRef.current) return
        setStatus("disconnected")
        Sentry.logger.error("Desktop failed to open", {
          "chat.id": chatId,
          ...(error instanceof Error && { "error.message": error.message }),
        })
      }
    },
    [changeControl, chatId, getScreen, refreshTime, setInteractive]
  )

  React.useEffect(() => {
    connectRef.current = connect
  }, [connect])

  const disconnect = React.useCallback(() => {
    toggleRequestRef.current++
    attemptRef.current++
    controlRequest.current++
    controlPending.current = null
    connectedRef.current = false
    viewerId.current = undefined
    setInteractive(false)
    setControl(null)
    rfbRef.current?.disconnect()
    rfbRef.current = null
  }, [setInteractive])
  const close = React.useCallback(() => {
    disconnect()
    setStatus("idle")
    setNotice(null)
    setInUseBy(null)
    setOpen(false)
    setFullscreen(false)
  }, [disconnect])

  React.useEffect(() => {
    function checkVisibility() {
      if (document.hidden && controlPending.current === "take") close()
    }
    document.addEventListener("visibilitychange", checkVisibility)
    return () =>
      document.removeEventListener("visibilitychange", checkVisibility)
  }, [close])

  const toggle = React.useCallback(async () => {
    if (open) {
      close()
      return false
    }
    // Opening the panel does not create or resume the computer.
    setOpen(true)
    const result = await getComputerStatus(chatId).catch(() => null)
    if (!result?.ok) return true
    setControl(result.control)
    setInUseBy(result.inUseBy)
    setAvailability(result.state)
    if (result.missing) setStatus("missing")
    else if (result.state === "paused") setStatus("paused")
    else setStatus("idle")
    return true
  }, [open, chatId, close])

  const openForLogin = React.useCallback(
    async (questionId: string) => {
      // Signing in is an explicit start, and the person needs the keys.
      pausedByPersonRef.current = false
      endedRetryRef.current = false
      if (loginHandoff.current?.questionId !== questionId)
        loginHandoff.current = { questionId, leaseId: crypto.randomUUID() }
      setOpen(true)
      setFullscreen(true)
      await connect(true)
    },
    [connect]
  )

  const finishLogin = React.useCallback(
    async (questionId: string) => {
      if (finishingLogin.current) return false
      const handoff = loginHandoff.current
      if (!handoff || handoff.questionId !== questionId) return true
      finishingLogin.current = true
      close()
      try {
        const result = await setComputerControl(chatId, "release", {
          leaseId: handoff.leaseId,
          viewerId: handoff.viewerId,
        })
        if (!result.ok) throw new Error(result.message)
        if (result.control.owner === "you")
          throw new Error("Computer control is still held")
        if (loginHandoff.current === handoff) loginHandoff.current = null
        return true
      } catch {
        toast.add({
          type: "error",
          title: "Couldn't hand back computer control",
          description: "Try again.",
        })
        return false
      } finally {
        finishingLogin.current = false
      }
    },
    [chatId, close]
  )

  const pause = React.useCallback(async () => {
    pausedByPersonRef.current = true
    setStatus("pausing")
    try {
      const result = await pauseDesktop(chatId)
      if (!result.ok) {
        pausedByPersonRef.current = false
        setStatus(rfbRef.current ? "connected" : "disconnected")
        toast.add({
          type: "error",
          title: "Couldn't pause the computer",
          description: result.message,
        })
        return
      }
      disconnect()
      setInUseBy(null)
      setStatus("paused")
    } catch {
      pausedByPersonRef.current = false
      setStatus(rfbRef.current ? "connected" : "disconnected")
      toast.add({
        type: "error",
        title: "Couldn't pause the computer",
        description: "Try again.",
      })
    }
  }, [chatId, disconnect])

  const reset = React.useCallback(async () => {
    disconnect()
    const attempt = attemptRef.current
    const result = await resetDesktop(chatId)
    if (result.ok && attempt === attemptRef.current) await connect()
    return result
  }, [chatId, connect, disconnect])

  const attachScreen = React.useCallback(
    (slot: HTMLElement) => {
      slot.appendChild(getScreen())
    },
    [getScreen]
  )

  React.useEffect(() => {
    return disconnect
  }, [disconnect])

  // Bots take turns on the computer, so keep "In use by" current while it shows
  React.useEffect(() => {
    if (!open || status !== "connected") return
    let active = true
    async function refreshControl() {
      if (!controlPending.current) {
        const request = controlRequest.current
        const next = await getComputerInUse(chatId).catch(() => null)
        if (!active) return
        if (controlRequest.current === request && connectedRef.current) {
          setInteractive(next?.control.owner === "you")
          setInUseBy(next?.inUseBy ?? null)
          setControl(next?.control ?? null)
        }
      }
      timer = setTimeout(refreshControl, 2_000)
    }
    let timer = setTimeout(refreshControl, 2_000)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [chatId, open, setInteractive, status])

  // The clock counts down from the server's figure, so refresh it now and then
  React.useEffect(() => {
    if (!open || status !== "connected") return
    const timer = setInterval(refreshTime, 60_000)
    return () => clearInterval(timer)
  }, [open, status, refreshTime])

  const value = React.useMemo(
    () => ({
      open,
      openForLogin,
      finishLogin,
      fullscreen,
      setFullscreen,
      toggle,
      close,
      status,
      notice,
      time,
      inUseBy,
      control,
      availability,
      copyText,
      connect: () => {
        endedRetryRef.current = false
        pausedByPersonRef.current = false
        void connect()
      },
      takeControl: () => void changeControl("take"),
      handBack: () => void changeControl("release"),
      resumeTask: () => void changeControl("resume"),
      pasteClipboard: () => {
        const rfb = rfbRef.current
        if (!rfb || !interactiveRef.current || document.hidden) return
        const epoch = clipboardEpoch.current
        void navigator.clipboard.readText().then(
          (text) => {
            const clipped = clampClipboardText(text)
            if (clipped && epoch === clipboardEpoch.current && !document.hidden)
              rfb.clipboardPasteFrom(clipped)
          },
          () => {}
        )
      },
      dismissCopy: () => {
        if (!copyText || !interactiveRef.current || document.hidden) return
        const epoch = clipboardEpoch.current
        void navigator.clipboard.writeText(copyText).then(
          () => {
            if (epoch === clipboardEpoch.current) setCopyText(null)
          },
          () => {}
        )
      },
      pause,
      reset,
      attachScreen,
      setInteractive,
    }),
    [
      open,
      openForLogin,
      finishLogin,
      fullscreen,
      toggle,
      close,
      status,
      notice,
      time,
      inUseBy,
      control,
      availability,
      copyText,
      connect,
      changeControl,
      pause,
      reset,
      attachScreen,
      setInteractive,
    ]
  )

  return <DesktopPanelContext value={value}>{children}</DesktopPanelContext>
}

// Time left on the computer: always for the small free allowance, and for a
// paid account once the period's time is nearly gone
function DesktopClock() {
  const { time, status } = useDesktopPanel()
  const running = status === "connected"
  const [now, setNow] = React.useState(() => Date.now())
  React.useEffect(() => {
    if (!running) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [running])
  if (!time || !showComputerClock(time.tier, time.remainingSeconds)) return null
  const left = running
    ? time.remainingSeconds - Math.max(0, now - time.at) / 1000
    : time.remainingSeconds
  return (
    <span className="mr-1 shrink-0 text-xs text-muted-foreground tabular-nums">
      {formatClock(left)} left
    </span>
  )
}

function DesktopControls({ fullscreen }: { fullscreen?: boolean }) {
  const { status, setFullscreen } = useDesktopPanel()
  return (
    <div className="flex shrink-0 items-center gap-1">
      <DesktopClock />
      {status === "connected" && !fullscreen ? (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Open the computer in fullscreen"
          onClick={() => setFullscreen(true)}
        >
          <MaximizeIcon />
        </Button>
      ) : null}
    </div>
  )
}

function ComputerBar() {
  const panel = useDesktopPanel()
  if (panel.status !== "connected" && panel.status !== "connecting") return null
  const label = computerBarLabel(
    panel.notice === "Reconnecting"
      ? { phase: "reconnecting" }
      : panel.status === "connecting"
        ? { phase: "starting" }
        : panel.control?.owner === "you"
          ? { phase: "control" }
          : panel.control?.owner === "bot"
            ? { phase: "bot", botName: panel.control.name }
            : { phase: "watching" }
  )
  const yours = panel.control?.owner === "you"
  return (
    <div className="flex shrink-0 items-center gap-2 border-t border-border bg-background px-3 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
      <p
        role="status"
        className="min-w-0 flex-1 truncate text-xs text-muted-foreground"
      >
        {label}
      </p>
      {panel.copyText ? (
        <Button variant="outline" size="sm" onClick={panel.dismissCopy}>
          Copy from computer
        </Button>
      ) : null}
      {yours ? (
        <Button variant="outline" size="sm" onClick={panel.pasteClipboard}>
          Paste
        </Button>
      ) : null}
      {panel.control?.resumeAvailable ? (
        <Button size="sm" onClick={panel.resumeTask}>
          Resume task
        </Button>
      ) : null}
      {yours ? (
        <Button variant="outline" size="sm" onClick={panel.handBack}>
          Hand control back
        </Button>
      ) : (
        <Button size="sm" onClick={panel.takeControl}>
          Take control
        </Button>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Computer actions"
            />
          }
        >
          <EllipsisIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem
            disabled={panel.status !== "connected"}
            onClick={panel.pause}
          >
            Pause computer
          </DropdownMenuItem>
          <DropdownMenuItem onClick={panel.connect}>Reconnect</DropdownMenuItem>
          <div className="p-1">
            <DesktopResetDialog reset={panel.reset} />
          </div>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

function DesktopExhausted() {
  const { notice, time } = useDesktopPanel()
  const tier = time?.tier
  return (
    <div
      role="status"
      className="flex flex-col items-center gap-3 px-4 text-center"
    >
      <p>{notice ?? computerTimeUsedUpMessage(tier)}</p>
      {tier === "paid" ? (
        <Link href="/usage" className={buttonVariants({ variant: "outline" })}>
          View usage
        </Link>
      ) : (
        <Link
          href="/pricing"
          className={buttonVariants({ variant: "outline" })}
        >
          See plans
        </Link>
      )}
    </div>
  )
}

function DesktopPlaceholder() {
  const { status, notice, connect, reset, availability } = useDesktopPanel()
  if (status === "connected") return null
  return (
    <div className="absolute inset-0 flex items-center justify-center text-sm text-muted-foreground">
      {status === "exhausted" ? (
        <DesktopExhausted />
      ) : status === "unavailable" ? (
        <div
          role="status"
          className="flex flex-col items-center gap-3 px-4 text-center"
        >
          <p>{notice}</p>
          <Button variant="outline" onClick={connect}>
            Try again
          </Button>
        </div>
      ) : status === "ended" ? (
        <div
          role="status"
          className="flex flex-col items-center gap-3 px-4 text-center"
        >
          <p>This computer session ended.</p>
          <Button variant="outline" onClick={connect}>
            Reconnect
          </Button>
        </div>
      ) : status === "missing" ? (
        <div className="flex flex-col items-center gap-3 px-4 text-center">
          <p>Your computer no longer exists.</p>
          <DesktopResetDialog reset={reset} />
        </div>
      ) : status === "disconnected" || status === "paused" ? (
        <Button variant="outline" onClick={connect}>
          Resume computer
        </Button>
      ) : status === "idle" ? (
        <div className="flex flex-col items-center gap-3 px-4 text-center">
          <p>
            {availability === "running"
              ? "The computer is on. Open the view when you want it."
              : "The computer stays off until you start it."}
          </p>
          <Button onClick={connect}>{computerStartLabel(availability)}</Button>
        </div>
      ) : (
        <div className="flex items-center gap-3" role="status">
          <Spinner />{" "}
          {status === "pausing"
            ? "Pausing computer…"
            : notice === "Reconnecting"
              ? "Reconnecting"
              : "Connecting to computer…"}
        </div>
      )}
    </div>
  )
}

function DesktopPanel() {
  const { open, toggle, attachScreen, fullscreen, setFullscreen } =
    useDesktopPanel()
  const isMobile = useIsMobile()
  const [panelSlot, setPanelSlot] = React.useState<HTMLDivElement | null>(null)
  const [dialogSlot, setDialogSlot] = React.useState<HTMLDivElement | null>(
    null
  )

  // The dialog's slot only exists while it is open, and wins while it does
  React.useLayoutEffect(() => {
    const slot = dialogSlot ?? panelSlot
    if (!slot) return
    attachScreen(slot)
  }, [dialogSlot, panelSlot, attachScreen])

  if (!open) return null

  const title = "Your computer"

  if (isMobile) {
    return (
      <Dialog
        open={open}
        onOpenChange={(nextOpen, details) => {
          // Escape belongs to the remote desktop; the explicit close control exits.
          if (!nextOpen && details.reason === "close-press") toggle()
        }}
        disablePointerDismissal
      >
        <DialogContent
          scrollable={false}
          initialFocus={false}
          className="flex h-svh max-w-none flex-col gap-0 rounded-none p-0 ring-0 sm:max-w-none"
        >
          <DialogHeader className="h-16 shrink-0 flex-row items-center gap-3 border-b px-4 pr-14">
            <DialogTitle className="min-w-0 flex-1 truncate p-0 text-sm">
              {title}
            </DialogTitle>
            <DesktopControls fullscreen />
          </DialogHeader>
          <DialogDescription className="sr-only">
            Your computer, shared by all your bots. Close this view to return to
            the conversation.
          </DialogDescription>
          <div className="relative min-h-0 flex-1 bg-background">
            <div ref={setDialogSlot} className="absolute inset-0" />
            <DesktopPlaceholder />
          </div>
          <ComputerBar />
        </DialogContent>
      </Dialog>
    )
  }

  return (
    <>
      <ResizableHandle withHandle />
      <ResizablePanel id="desktop" defaultSize="50%" minSize="20%">
        <Dialog
          open={fullscreen}
          onOpenChange={(open, eventDetails) => {
            // Escape belongs to the desktop; only the close button closes
            if (!open && eventDetails.reason !== "close-press") return
            setFullscreen(open)
          }}
          disablePointerDismissal
        >
          <div className="flex h-full flex-col bg-sidebar/50">
            <div className="flex h-16 shrink-0 items-center gap-3 border-b border-border/60 px-4">
              <MonitorIcon className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
                {title}
              </span>
              <DesktopControls />
            </div>
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="flex min-h-0 flex-1 items-center justify-center p-6">
                <AspectRatio
                  ratio={4 / 3}
                  className="w-full max-w-2xl overflow-hidden rounded-2xl bg-background ring-1 ring-foreground/10"
                >
                  <div ref={setPanelSlot} className="absolute inset-0" />
                  <DesktopPlaceholder />
                </AspectRatio>
              </div>
              {fullscreen ? null : <ComputerBar />}
            </div>
          </div>
          <DialogContent
            scrollable={false}
            initialFocus={false}
            className="flex h-svh max-w-none flex-col gap-0 rounded-none p-0 ring-0 sm:max-w-none"
          >
            <DialogHeader className="h-16 shrink-0 justify-center border-b px-6">
              <DialogTitle className="text-sm">{title}</DialogTitle>
            </DialogHeader>
            <DialogDescription className="sr-only">
              Your computer, shared by all your bots. Close this view to return
              to the conversation.
            </DialogDescription>
            <div className="relative min-h-0 flex-1 bg-background">
              <div ref={setDialogSlot} className="absolute inset-0" />
              <DesktopPlaceholder />
            </div>
            <ComputerBar />
          </DialogContent>
        </Dialog>
      </ResizablePanel>
    </>
  )
}

export { DesktopPanel, DesktopPanelProvider, useDesktopPanel }
