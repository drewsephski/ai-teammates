// Whether this viewer's bytes may include keys, pointer and clipboard.
// A denied answer is reused briefly so a failed read cannot flap open.
// An allowed answer is not reused: the next chunk asks again, and concurrent
// chunks share that one read. A thrown read denies input.

export function createDesktopInputGate(
  read: () => Promise<boolean>,
  options: { now?: () => number; denyMs?: number } = {}
) {
  const now = options.now ?? Date.now
  const denyMs = options.denyMs ?? 200
  let pending: Promise<boolean> | null = null
  let deniedUntil = 0

  return {
    allowed() {
      if (now() < deniedUntil) return Promise.resolve(false)
      if (!pending) {
        // Start the read now, so two chunks in the same turn share it.
        let started: Promise<boolean>
        try {
          started = Promise.resolve(read())
        } catch {
          started = Promise.reject(new Error("computer control unreadable"))
        }
        const flight = started
          .then((value) => {
            if (!value) deniedUntil = now() + denyMs
            return value === true
          })
          .catch(() => {
            deniedUntil = now() + denyMs
            return false
          })
          .finally(() => {
            if (pending === flight) pending = null
          })
        pending = flight
      }
      return pending
    },
  }
}
