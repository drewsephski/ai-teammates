import { and, eq } from "drizzle-orm"

import { db } from "@/db"
import { pushDevices, pushDeviceSchema, type PushDevice } from "@/db/schema"
import { deviceRegistrationCurrent } from "@/lib/push-device-policy"

// A phone signs in on one account at a time: registering moves the token
export async function registerDevice(userId: string, input: PushDevice) {
  const values = pushDeviceSchema.parse(input)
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
  if (deviceRegistrationCurrent(current, userId, values.platform, now))
    return { registered: true }
  await db
    .insert(pushDevices)
    .values({ ...values, userId, lastSeenAt: now })
    .onConflictDoUpdate({
      target: pushDevices.token,
      set: { userId, platform: values.platform, lastSeenAt: now },
    })
  return { registered: true }
}

export async function removeDevice(userId: string, token: string) {
  await db
    .delete(pushDevices)
    .where(and(eq(pushDevices.token, token), eq(pushDevices.userId, userId)))
  return { removed: true }
}
