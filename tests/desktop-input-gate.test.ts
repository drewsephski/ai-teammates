import assert from "node:assert/strict"
import test from "node:test"

import { createDesktopInputGate } from "../lib/desktop-input-gate"

test("a failed read denies input and does not ask again until the deny window passes", async () => {
  let time = 1_000
  let reads = 0
  const gate = createDesktopInputGate(
    async () => {
      reads++
      throw new Error("database unavailable")
    },
    { now: () => time, denyMs: 200 }
  )
  assert.equal(await gate.allowed(), false)
  assert.equal(await gate.allowed(), false)
  assert.equal(reads, 1)
  time += 200
  assert.equal(await gate.allowed(), false)
  assert.equal(reads, 2)
})

test("an allow is not cached, and concurrent checks share one read", async () => {
  let reads = 0
  let release: (value: boolean) => void = () => {}
  const gate = createDesktopInputGate(
    () =>
      new Promise((resolve) => {
        reads++
        release = resolve
      })
  )
  const first = gate.allowed()
  const second = gate.allowed()
  assert.equal(reads, 1)
  release(true)
  assert.equal(await first, true)
  assert.equal(await second, true)

  let later = 0
  const again = createDesktopInputGate(async () => {
    later++
    return true
  })
  assert.equal(await again.allowed(), true)
  assert.equal(await again.allowed(), true)
  assert.equal(later, 2)
})

test("a bot holding the computer denies input", async () => {
  let owner: "bot" | "you" | "none" = "bot"
  let reads = 0
  const gate = createDesktopInputGate(async () => {
    reads++
    return owner !== "bot"
  })
  assert.equal(await gate.allowed(), false)
  owner = "you"
  assert.equal(await gate.allowed(), false)
  assert.equal(reads, 1)
})
