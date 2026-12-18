import assert from "node:assert/strict"
import { test } from "node:test"
import { createComputerResumeChannel } from "../lib/computer-resume-channel"
import type { ComputerResume } from "../lib/computer-control-policy"

test("a resumed task waits for the original chat and is delivered once", () => {
  const channel = createComputerResumeChannel()
  const other: ComputerResume[] = []
  const received: ComputerResume[] = []
  const notice = { chatId: "original", inputSeq: 73 }
  const offOther = channel.subscribe("viewer", (value) => other.push(value))
  channel.publish(notice)
  assert.deepEqual(other, [])
  const off = channel.subscribe("original", (value) => received.push(value))
  off()
  const offAgain = channel.subscribe("original", (value) =>
    received.push(value)
  )
  assert.deepEqual(received, [notice])
  offAgain()
  offOther()
})
