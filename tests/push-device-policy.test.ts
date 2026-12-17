import assert from "node:assert/strict"
import test from "node:test"

import {
  DEVICE_REFRESH_MS,
  deviceRegistrationCurrent,
} from "@/lib/push-device-policy"

const now = new Date("2026-12-17T12:00:00Z")
const row = (
  overrides: Partial<{
    userId: string
    platform: string
    lastSeenAt: Date
  }> = {}
) => ({
  userId: "user_a",
  platform: "ios",
  lastSeenAt: new Date(now.getTime() - 1000),
  ...overrides,
})

test("a recent registration for the same account and platform is current", () => {
  assert.equal(deviceRegistrationCurrent(row(), "user_a", "ios", now), true)
})

test("a new token, another account, another platform or a stale row is written", () => {
  assert.equal(
    deviceRegistrationCurrent(undefined, "user_a", "ios", now),
    false
  )
  assert.equal(deviceRegistrationCurrent(row(), "user_b", "ios", now), false)
  assert.equal(
    deviceRegistrationCurrent(row(), "user_a", "android", now),
    false
  )
  assert.equal(
    deviceRegistrationCurrent(
      row({ lastSeenAt: new Date(now.getTime() - DEVICE_REFRESH_MS) }),
      "user_a",
      "ios",
      now
    ),
    false
  )
})
