import { and, eq } from "drizzle-orm"

import { db } from "@/db"
import { pushDevices, pushDeviceSchema, type PushDevice } from "@/db/schema"
import { deviceRegistrationCurrent } from "@/lib/push-device-policy"

// Build 33 can send hundreds of identical POSTs while a single query is
// pending. Share only concurrent operations in this process. Postgres remains
// authoritative across instances and on every subsequent visit.
type DeviceOperation = {
  userId: string
  kind: PushDevice["platform"] | "remove"
  done: Promise<void>
}
const pending = new Map<string, DeviceOperation>()

function syncDevice(
  token: string,
  userId: string,
  kind: DeviceOperation["kind"],
  run: () => Promise<void>
) {
  const previous = pending.get(token)
  if (previous?.userId === userId && previous.kind === kind)
    return previous.done

  // Preserve the order of account changes and sign-outs, even when an
  // earlier registration fails. Its callers still receive the failure.
  const work = previous ? previous.done.then(run, run) : run()
  const done = work.finally(() => {
    if (pending.get(token)?.done === done) pending.delete(token)
  })
  pending.set(token, { userId, kind, done })
  return done
}

// A phone signs in on one account at a time: registering moves the token
export async function registerDevice(userId: string, input: PushDevice) {
  const values = pushDeviceSchema.parse(input)
  await syncDevice(values.token, userId, values.platform, () =>
    saveDevice(userId, values)
  )
  return { registered: true }
}

async function saveDevice(userId: string, values: PushDevice) {
  const now = new Date()
  // A plain read takes no row lock, so repeats return at once
  const [current] = await db
    .select({
      userId: pushDevices.userId,
      platform: pushDevices.platform,
      lastSeenAt: pushDevices.lastSeenAt,
    })
    .from(pushDevices)
    .where(eq(pushDevices.token, values.token))
  if (deviceRegistrationCurrent(current, userId, values.platform, now)) return
  await db
    .insert(pushDevices)
    .values({ ...values, userId, lastSeenAt: now })
    .onConflictDoUpdate({
      target: pushDevices.token,
      set: { userId, platform: values.platform, lastSeenAt: now },
    })
}

export async function removeDevice(userId: string, token: string) {
  await syncDevice(token, userId, "remove", async () => {
    await db
      .delete(pushDevices)
      .where(and(eq(pushDevices.token, token), eq(pushDevices.userId, userId)))
  })
  return { removed: true }
}
