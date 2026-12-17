"use client"
import type RFB from "@novnc/novnc"
import { useEffect, useRef, useState } from "react"
import {
  KeyboardIcon,
  LockKeyholeIcon,
  GlobeIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from "lucide-react"
import { privateSignIn } from "@/actions/private-auth"
import { toast } from "@/components/ui/toast"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { PRIVATE_FAILED, type PrivateResult } from "@/lib/private-auth-policy"

type Props = {
  chatId: string
  questionId?: string
  hostname?: string
  disabled?: boolean
  label: string
  onDone?: (complete: boolean) => void
}

export function PrivateSignIn({
  chatId,
  questionId,
  hostname,
  disabled,
  label,
  onDone,
}: Props) {
  const [open, setOpen] = useState(false)
  const [session, setSession] = useState<PrivateResult>()
  const [site, setSite] = useState<string | null>(null)
  const [approved, approve] = useState<string>()
  const [settings, setSettings] = useState(false)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const [connected, setConnected] = useState(false)
  const [zoom, setZoom] = useState(false)
  const screen = useRef<HTMLDivElement>(null)
  const client = useRef<RFB | null>(null)
  const keyboard = useRef<HTMLDivElement>(null)
  const locked = useRef(false)
  const viewer = session?.viewer
  const changed = !!site && site !== approved
  const blocked = (!site && !settings) || changed
  async function start() {
    if (locked.current) return
    locked.current = true
    setOpen(true)
    setBusy(true)
    setError("")
    setConnected(false)
    setSite(null)
    setSettings(false)
    setSession(undefined)
    try {
      const status = await privateSignIn(chatId, { action: "status" })
      if (!status.ok) return setError(status.message)
      const result = await privateSignIn(
        chatId,
        !questionId && status.result.viewer
          ? { action: "reconnect", viewer: status.result.viewer }
          : { action: "start", questionId }
      )
      if (!result.ok) return setError(result.message)
      approve(hostname)
      setSite(result.result.hostname ?? null)
      setSession(result.result)
    } catch {
      setError(PRIVATE_FAILED)
    } finally {
      locked.current = false
      setBusy(false)
    }
  }
  useEffect(() => {
    if (!open || !session?.url || !viewer) return
    const url = new URL(session.url, window.location.origin)
    url.protocol = location.protocol === "https:" ? "wss:" : "ws:"
    let live = true
    const dropped = () => {
      if (live) {
        setConnected(false)
        setError(
          "Connection lost. Sign-in stays private. Reconnect to continue."
        )
      }
    }
    const timer = setTimeout(dropped, 20000)
    void import("@novnc/novnc")
      .then(({ default: Client }) => {
        if (!live || !screen.current) return
        const rfb = new Client(screen.current, new WebSocket(url))
        client.current = rfb
        rfb.viewOnly = true
        rfb.scaleViewport = true
        rfb.addEventListener("connect", () => {
          if (live) {
            clearTimeout(timer)
            setConnected(true)
          }
        })
        rfb.addEventListener("disconnect", dropped)
        rfb.addEventListener("securityfailure", dropped)
      })
      .catch(dropped)
    return () => {
      live = false
      clearTimeout(timer)
      client.current?.disconnect()
      client.current = null
    }
  }, [open, session?.url, viewer])
  useEffect(() => {
    if (!open || !viewer || !connected) return
    let live = true
    let timer: ReturnType<typeof setTimeout>
    async function poll(id: string) {
      const result = await privateSignIn(chatId, {
        action: "site",
        viewer: id,
      }).catch(() => null)
      if (!live) return
      setSettings(!!result?.ok && !!result.result.settings)
      setSite(result?.ok ? (result.result.hostname ?? null) : null)
      timer = setTimeout(() => void poll(id), 1600)
    }
    void poll(viewer)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [open, viewer, chatId, connected])
  useEffect(() => {
    const rfb = client.current
    if (!rfb || !connected) return
    rfb.viewOnly = blocked || busy
    rfb.scaleViewport = !zoom
    rfb.clipViewport = zoom
    rfb.dragViewport = zoom
    if (!rfb.viewOnly) rfb.focus()
  }, [connected, zoom, blocked, busy])
  // Mobile browsers only open an IME for an editable element. Prevent the
  // edit itself and forward key events directly to the focused VNC client.
  useEffect(() => {
    const target = keyboard.current
    if (!target || !connected || !open) return
    function send(key: number) {
      const rfb = client.current
      if (rfb && !rfb.viewOnly) rfb.sendKey(key, null)
    }
    function input(event: InputEvent) {
      event.preventDefault()
      if (event.inputType === "deleteContentBackward") send(0xff08)
      if (
        event.inputType === "insertParagraph" ||
        event.inputType === "insertLineBreak"
      )
        send(0xff0d)
      if (event.inputType === "insertText")
        for (const char of event.data ?? "") {
          const code = char.codePointAt(0)!
          if (code >= 32) send(code <= 255 ? code : 0x01000000 | code)
        }
    }
    target.addEventListener("beforeinput", input)
    return () => target.removeEventListener("beforeinput", input)
  }, [connected, open])
  async function finish(complete: boolean) {
    if (!viewer || locked.current) return
    locked.current = true
    setBusy(true)
    try {
      const response = await privateSignIn(chatId, {
        action: "finish",
        viewer,
        outcome: complete ? "continue" : "cancel",
      })
      if (!response.ok) return setError(response.message)
      setOpen(false)
      setSession(undefined)
      onDone?.(complete)
    } catch {
      setError(PRIVATE_FAILED)
    } finally {
      locked.current = false
      setBusy(false)
    }
  }
  return (
    <>
      <Button
        disabled={busy || disabled}
        onClick={() => void start()}
        variant={questionId ? "default" : "outline"}
      >
        <LockKeyholeIcon />
        {label}
      </Button>
      {questionId && (
        <Button
          variant="ghost"
          disabled={disabled || busy}
          onClick={async () => {
            const status = await privateSignIn(chatId, {
              action: "status",
            }).catch(() => null)
            if (!status?.ok)
              return toast.add({
                type: "error",
                title: "Couldn’t check sign-in. Try again.",
              })
            if (status.result.viewer) return start()
            onDone?.(false)
          }}
        >
          Cancel
        </Button>
      )}
      <Dialog
        open={open}
        onOpenChange={(value) => {
          if (!value && !busy) setOpen(false)
        }}
      >
        <DialogContent
          showCloseButton={false}
          scrollable={false}
          className="sentry-block flex h-dvh max-w-none flex-col gap-0 rounded-none bg-background p-0 sm:max-w-none"
          data-sentry-block=""
        >
          <header className="flex items-center gap-3 border-b px-4 py-3">
            <LockKeyholeIcon className="size-4 shrink-0" />
            <div className="min-w-0 flex-1">
              <DialogTitle className="text-sm">Private sign-in</DialogTitle>
              <p
                className="text-xs break-all text-muted-foreground"
                aria-live="polite"
              >
                {site || (settings ? "Firefox settings" : "Checking Firefox…")}
              </p>
            </div>
            <div
              ref={keyboard}
              className="absolute size-px overflow-hidden text-base opacity-0"
              role="textbox"
              aria-label="Remote keyboard"
              tabIndex={-1}
              contentEditable="plaintext-only"
              inputMode="text"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              onInput={(event) => {
                event.currentTarget.textContent = ""
              }}
              onPaste={(event) => event.preventDefault()}
            />
            <Button
              variant="ghost"
              size="icon"
              aria-label="Remote keyboard"
              disabled={!connected || blocked}
              onClick={() => keyboard.current?.focus({ preventScroll: true })}
            >
              <KeyboardIcon />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              disabled={!connected}
              aria-label={zoom ? "Fit screen" : "Zoom and pan"}
              onClick={() => setZoom(!zoom)}
            >
              {zoom ? <ZoomOutIcon /> : <ZoomInIcon />}
            </Button>
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => setOpen(false)}
            >
              Hide
            </Button>
          </header>
          {connected && blocked && (
            <div
              role="status"
              className="flex flex-wrap items-center justify-center gap-3 bg-muted p-3"
            >
              <GlobeIcon className="size-4" />
              {changed
                ? "Check the website before typing."
                : "Waiting for a verified HTTPS page."}
              {site && (
                <Button onClick={() => approve(site)}>Allow this site</Button>
              )}
            </div>
          )}
          <div className="relative min-h-0 flex-1">
            <div className="absolute inset-0" ref={screen} />
            {(!connected || error) && (
              <div
                role="status"
                className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-background p-6 text-center"
              >
                {error || "Securing the computer…"}
                {error && (
                  <Button disabled={busy} onClick={() => void start()}>
                    Reconnect
                  </Button>
                )}
              </div>
            )}
          </div>
          <footer className="space-y-2 border-t p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] text-center">
            <p className="text-xs text-muted-foreground">
              Hide keeps bots blocked. Continue or cancel closes all Firefox
              windows. Your bots can reuse saved sessions.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button
                variant="ghost"
                disabled={!connected || busy}
                onClick={async () => {
                  if (!viewer) return
                  const result = await privateSignIn(chatId, {
                    action: "settings",
                    viewer,
                  }).catch(() => null)
                  if (!result?.ok) setError(PRIVATE_FAILED)
                }}
              >
                Manage site data
              </Button>
              <Button
                variant="outline"
                disabled={!viewer || busy}
                onClick={() => void finish(false)}
              >
                Cancel
              </Button>
              {questionId && (
                <Button
                  disabled={busy || blocked || !site || !connected || !!error}
                  onClick={() => void finish(true)}
                >
                  Continue in Krafty
                </Button>
              )}
            </div>
          </footer>
        </DialogContent>
      </Dialog>
    </>
  )
}
