import type { IncomingMessage } from "node:http"
import type { Duplex } from "node:stream"
import { createClerkClient } from "@clerk/backend"
import { and, eq } from "drizzle-orm"
import { WebSocket, WebSocketServer } from "ws"

import {
  ensureAccountComputer,
  readComputerControl,
  releaseHumanComputerLease,
  renewHumanComputerLease,
  touchComputer,
} from "@/lib/account-computer"
import { createDesktopInputGate } from "@/lib/desktop-input-gate"
import { desktopAuth } from "@/lib/desktop-gateway-auth"
import {
  desktopViewerId,
  TicketReplayGuard,
  verifyDesktopTicket,
} from "@/lib/desktop-ticket"
import {
  confirmDesktopViewer,
  pendingDesktopPause,
  registerDesktopStream,
  registerDesktopViewer,
} from "@/lib/desktop-viewer-registry"
import { db } from "@/db"
import { chats } from "@/db/schema"
import {
  bridgeDesktop,
  classifyDesktopTermination,
  closeViewer,
  type DesktopClose,
} from "@/lib/desktop-bridge"
import {
  getComputerInfo,
  getDesktopConnection,
  meterSandbox,
  renewComputerDesktop,
} from "@/lib/e2b"
import { ComputerAllowanceSpentError } from "@/lib/sandbox-lifecycle"
import {
  COMPUTERS_BUSY_ERROR,
  DESKTOP_CLOSE,
  desktopHeartbeatMs,
  isProviderCapacityError,
} from "@/lib/sandbox-policy"
import { getUsage } from "@/lib/usage"

const clerk = createClerkClient({
  secretKey: process.env.CLERK_SECRET_KEY,
  publishableKey: process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY,
})
const sockets = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 })
const usedTickets = new TicketReplayGuard()
// Open viewers per account. The last one to leave releases a human lease.
const openViewers = new Map<string, number>()

// Who is connecting. A ticket was minted by POST /api/v1/chats/:id/desktop,
// which already checked this user's computer time a minute ago. Every plan may
// view its computer while it has seconds left; that is checked below.
async function desktopUser(
  credentials: Exclude<ReturnType<typeof desktopAuth>, { ok: false }>,
  url: URL,
  chatId: string
) {
  if (credentials.kind === "ticket") {
    const holder = verifyDesktopTicket(
      credentials.ticket,
      chatId,
      process.env.CLERK_SECRET_KEY ?? "",
      usedTickets
    )
    return holder
      ? { userId: holder.userId, viewerId: desktopViewerId(credentials.ticket) }
      : null
  }
  const session = await clerk.authenticateRequest(
    new Request(url, { headers: credentials.headers }),
    { authorizedParties: credentials.authorizedParties }
  )
  const auth = session.toAuth()
  if (!auth?.userId) return null
  return { userId: auth.userId, viewerId: undefined }
}

export async function upgradeDesktop(
  request: IncomingMessage,
  socket: Duplex,
  head: Buffer
) {
  const reject = (status: number) => {
    socket.write(`HTTP/1.1 ${status} Rejected\r\nConnection: close\r\n\r\n`)
    socket.destroy()
  }
  try {
    const protocol =
      request.headers["x-forwarded-proto"] === "https" ? "https" : "http"
    const origin = `${protocol}://${request.headers.host}`
    const url = new URL(request.url!, origin)
    // Browser WebSockets carry cookies, so cross-origin attempts are rejected
    // before auth; native apps without an Origin must bring a bearer token.
    const credentials = desktopAuth(request.headers, url, origin)
    if (!credentials.ok) return reject(credentials.status)
    const match = /^\/api\/chats\/([^/]+)\/desktop$/.exec(url.pathname)
    if (!match) return reject(404)
    const chatId = decodeURIComponent(match[1])
    const auth = await desktopUser(credentials, url, chatId)
    if (!auth) return reject(401)
    const userId = auth.userId
    // Any chat of the person's streams the account's one computer
    const [chat] = await db
      .select({ id: chats.id })
      .from(chats)
      .where(and(eq(chats.id, chatId), eq(chats.userId, auth.userId)))
    if (!chat) return reject(404)
    const usage = await getUsage(auth.userId)
    // Free and paid alike: the viewer needs computer time left
    if (!usage || usage.remaining.sandbox <= 0) return reject(403)
    const sandboxId = await ensureAccountComputer(auth.userId)
    if (pendingDesktopPause(userId)) return reject(409)
    // Looking at the computer is use: it restarts the free plan's 30-day clock
    await touchComputer(auth.userId).catch(() => {})
    const connection = await getDesktopConnection(sandboxId)
    if (socket.destroyed) return
    // Neither the provider API key nor the private ingress token crosses to UI.
    const upstream = new WebSocket(connection.url, {
      headers: { "e2b-traffic-access-token": connection.token },
      handshakeTimeout: 15_000,
      maxPayload: 16 * 1024 * 1024,
    })
    let client: WebSocket | undefined
    let bridge: ReturnType<typeof bridgeDesktop> | undefined
    // Before the viewer is attached there is nothing to explain; afterwards
    // the bridge closes the viewer with the code (4429 usage_limit, 4410
    // session_ended) so the app can say why and offer to reconnect.
    const cleanup = (close?: DesktopClose) => {
      if (bridge) return bridge.close(close)
      upstream.terminate()
      closeViewer(client, close)
    }
    socket.on("close", () => cleanup())
    upstream.on("error", () => {
      if (!client) reject(502)
      cleanup()
    })
    upstream.once("open", () => {
      if (socket.destroyed) return cleanup()
      sockets.handleUpgrade(request, socket, head, (viewer) => {
        client = viewer
        if (pendingDesktopPause(userId)) return cleanup(DESKTOP_CLOSE.paused)
        const unregister = auth.viewerId
          ? registerDesktopViewer(auth.viewerId, {
              userId,
              chatId,
              confirm: (signal) => confirmDesktopViewer(viewer, signal),
              isOpen: () =>
                !socket.destroyed &&
                viewer.readyState === WebSocket.OPEN &&
                upstream.readyState === WebSocket.OPEN,
            })
          : undefined
        viewer.once("close", () => unregister?.())
        upstream.once("close", () => unregister?.())
        openViewers.set(userId, (openViewers.get(userId) ?? 0) + 1)
        // Fail closed until the lease is known, and again whenever a read
        // fails. An allow is not cached: the next chunk reads the lease.
        const input = createDesktopInputGate(() =>
          readComputerControl(userId).then((control) => control.owner !== "bot")
        )
        bridge = bridgeDesktop(viewer, upstream, {
          // The provider ended the stream: its timeout paused the computer,
          // most likely because the allowance ran out. Meter, then say which.
          onUpstreamClosed: async () => {
            if (pendingDesktopPause(userId)) return DESKTOP_CLOSE.paused
            await meterSandbox(sandboxId)
            const left = await getUsage(auth.userId)
            const info = await getComputerInfo(sandboxId).catch(() => null)
            if (pendingDesktopPause(userId)) return DESKTOP_CLOSE.paused
            return classifyDesktopTermination({
              remainingSeconds: left?.remaining.sandbox,
              session:
                info &&
                info.state === "running" &&
                info.startedAt.getTime() === connection.startedAt.getTime()
                  ? "running"
                  : "ended",
            })
          },
          allowInput: () => input.allowed(),
        })
        const unregisterStream = registerDesktopStream(userId, () =>
          cleanup(DESKTOP_CLOSE.paused)
        )
        let timer: ReturnType<typeof setTimeout> | undefined
        let closed = false
        let last: number | null = usage.remaining.sandbox
        const schedule = (remainingSeconds: number | null) => {
          if (closed) return
          // Often enough to stay inside a short idle timeout, which is what
          // keeps a small allowance from draining
          timer = setTimeout(beat, desktopHeartbeatMs(remainingSeconds))
        }
        async function beat() {
          try {
            // A person who is watching keeps their lease. An agent lease is
            // renewed only by that turn.
            await renewHumanComputerLease(userId).catch(() => {})
            // Meters, rechecks the allowance and renews only a still-running
            // session; a manual/session-limit pause or a spent allowance
            // disconnects the viewer and requires an explicit Resume.
            // null: a running tool held the computer, so nothing was read
            last =
              (await renewComputerDesktop(sandboxId, connection.startedAt)) ??
              last
            schedule(last)
          } catch (error) {
            cleanup(
              pendingDesktopPause(userId)
                ? DESKTOP_CLOSE.paused
                : classifyDesktopTermination({ error })
            )
          }
        }
        schedule(usage.remaining.sandbox)
        let viewerLeft = false
        viewer.once("close", () => {
          closed = true
          clearTimeout(timer)
          unregisterStream()
          if (viewerLeft) return
          viewerLeft = true
          const left = (openViewers.get(userId) ?? 1) - 1
          if (left > 0) {
            openViewers.set(userId, left)
            return
          }
          openViewers.delete(userId)
          // The last screen on this process left. An agent lease stays with
          // its turn. An interrupted task stays too, so Resume still finds it
          // after a blip; only an idle human lease is cleared.
          void releaseHumanComputerLease(
            userId,
            ["idle"],
            undefined,
            () => !openViewers.has(userId)
          ).catch(() => {})
        })
      })
    })
  } catch (error) {
    // At E2B's cap, say so: open the socket only to close it with a code the
    // viewer can read (a refused upgrade's status never reaches the page)
    const busy =
      (error instanceof Error && error.message === COMPUTERS_BUSY_ERROR) ||
      isProviderCapacityError(error)
    if (busy && !socket.destroyed)
      return sockets.handleUpgrade(request, socket, head, (viewer) =>
        closeViewer(viewer, DESKTOP_CLOSE.computersBusy)
      )
    // A viewer asking after the time ran out is refused like any other
    reject(error instanceof ComputerAllowanceSpentError ? 403 : 503)
  }
}
