// The gateway resumes the sandbox before accepting the WebSocket. Pausing
// earlier can let a late upgrade wake the computer again after Close succeeds.
export async function pauseAfterDesktopUpgrade<T>(
  socket: (EventTarget & Pick<WebSocket, "readyState">) | null,
  pause: () => Promise<T>
) {
  if (socket?.readyState === WebSocket.CONNECTING) {
    await new Promise<void>((resolve, reject) => {
      function cleanup() {
        clearTimeout(timer)
        socket?.removeEventListener("open", ready)
        socket?.removeEventListener("close", ready)
      }
      function ready() {
        cleanup()
        resolve()
      }
      const timer = setTimeout(() => {
        cleanup()
        reject(new Error("Desktop connection timed out"))
      }, 30_000)
      socket.addEventListener("open", ready)
      socket.addEventListener("close", ready)
    })
  }
  return pause()
}
