import { randomBytes } from "node:crypto"
import { WebSocket } from "ws"

// The gateway and Next handlers are bundled separately in the same custom
// server. Share the registry across both bundles, but fail closed across
// processes: the process granting control must also hold the viewer socket.
type Viewer = {
  userId: string
  chatId: string
  isOpen: () => boolean
  confirm?: (signal?: AbortSignal) => Promise<boolean>
}

const registryKey = Symbol.for("krafty.desktop-viewers")
const processState = globalThis as typeof globalThis & {
  [registryKey]?: Map<string, Viewer>
}
const viewers = (processState[registryKey] ??= new Map())

export function registerDesktopViewer(id: string, viewer: Viewer) {
  viewers.set(id, viewer)
  return () => {
    if (viewers.get(id) === viewer) viewers.delete(id)
  }
}

// Sign-in completion ends this viewer's authority before releasing its
// lease. A take request still in flight must not overtake the handback.
export function endDesktopViewerControl(
  id: string | undefined,
  userId: string,
  chatId: string
) {
  if (!id) return
  const viewer = viewers.get(id)
  if (viewer?.userId === userId && viewer.chatId === chatId) viewers.delete(id)
}

export function liveDesktopViewer(
  id: string | undefined,
  userId: string,
  chatId: string
) {
  if (!id) return null
  const viewer = viewers.get(id)
  if (!viewer || viewer.userId !== userId || viewer.chatId !== chatId)
    return null
  return {
    isLive: () => viewers.get(id) === viewer && viewer.isOpen(),
    confirm: viewer.confirm,
  }
}

// A phone can stop responding before TCP notices the disconnect. Only the
// requesting viewer can answer this ping. Check the registry again inside
// the lease transaction after this asynchronous round trip.
export function confirmDesktopViewer(
  socket: WebSocket,
  signal?: AbortSignal,
  timeoutMs = 3_000
): Promise<boolean> {
  if (socket.readyState !== WebSocket.OPEN || signal?.aborted)
    return Promise.resolve(false)
  return new Promise((resolve) => {
    const challenge = randomBytes(16)
    const timer = setTimeout(() => finish(false), timeoutMs)
    const failed = () => finish(false)
    const received = (pong: Buffer) => {
      if (challenge.equals(pong)) finish(true)
    }
    function finish(result: boolean) {
      clearTimeout(timer)
      socket.off("pong", received)
      socket.off("close", failed)
      signal?.removeEventListener("abort", failed)
      resolve(result)
    }
    socket.on("pong", received)
    socket.once("close", failed)
    signal?.addEventListener("abort", failed, { once: true })
    socket.ping(challenge, undefined, (error) => {
      if (error) failed()
    })
  })
}
