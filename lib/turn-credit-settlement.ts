import { turnCredit } from "./turn-spend"

type CreditEntry = Readonly<{
  userId: string
  kind: "ai"
  amount: number
  idempotencyKey: string
}>

type Turn = Parameters<typeof turnCredit>[0] & {
  userId?: string
  usageKey: string
}

type CreditState = {
  attempts: number
  credited: number
  entry?: CreditEntry
}

export function createTurnCredit(): CreditState {
  return { attempts: 0, credited: 0 }
}

// Only plain data belongs in chat.local. Overlapping hooks on the same
// worker share the live write without putting a Promise into tool metadata.
const inFlight = new WeakMap<CreditState, Promise<void>>()

export async function settleTurnCredit(
  state: CreditState,
  turn: Turn,
  record: (entries: CreditEntry[]) => Promise<void>,
  phase: "receipt" | "completion"
) {
  if (state.credited) return
  if (!state.entry) {
    const credit = turnCredit(turn)
    if (!credit || !turn.userId) return
    // A rejected write may already have committed. Replay the exact row.
    state.entry = {
      userId: turn.userId,
      kind: "ai",
      amount: -credit,
      idempotencyKey: `${turn.usageKey}:credit`,
    }
  }
  const entry = state.entry
  function write() {
    const pending = inFlight.get(state)
    if (pending) return pending
    if (state.credited || state.attempts >= 2) return
    state.attempts++
    const attempt = Promise.resolve()
      .then(() => record([entry]))
      .then(() => {
        state.credited = -entry.amount
      })
      .finally(() => inFlight.delete(state))
    inFlight.set(state, attempt)
    return attempt
  }

  // Completion gets the retry even when a thrown turn skipped the receipt.
  if (phase === "receipt" && state.attempts) return inFlight.get(state)
  const attempt = write()
  if (phase === "completion" && state.attempts === 1)
    return attempt?.catch(write)
  return attempt
}
