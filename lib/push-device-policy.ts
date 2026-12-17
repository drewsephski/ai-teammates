// A phone registers its push token on launch. When the stored row already
// belongs to the same account and platform and was seen recently, writing it
// again changes nothing useful, and a client stuck re-registering (app build
// 33 sent thousands a minute) would otherwise queue every write on the same
// row lock and slow every other request.
export const DEVICE_REFRESH_MS = 60 * 60 * 1000

export function deviceRegistrationCurrent(
  row: { userId: string; platform: string; lastSeenAt: Date } | undefined,
  userId: string,
  platform: string,
  now: Date
) {
  return (
    !!row &&
    row.userId === userId &&
    row.platform === platform &&
    now.getTime() - row.lastSeenAt.getTime() < DEVICE_REFRESH_MS
  )
}
