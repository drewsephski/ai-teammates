import assert from "node:assert/strict"
import { test } from "node:test"
import {
  createTurnCredit,
  settleTurnCredit,
} from "../lib/turn-credit-settlement"
import { turnFailed } from "../lib/turn-spend"

const failed = {
  userId: "owner",
  usageKey: "ai:run:1",
  spent: 55_000,
  failed: true,
  repeated: 0,
  stepSpends: [40_000, 10_000, 5_000],
}

test("a failed reply acknowledges one credit across both hooks", async (t) => {
  const state = createTurnCredit()
  const record = t.mock.fn(async () => {})
  await settleTurnCredit(state, failed, record, "receipt")
  assert.equal(state.credited, failed.spent)
  await settleTurnCredit(state, failed, record, "completion")
  assert.equal(record.mock.callCount(), 1)
  assert.deepEqual(record.mock.calls[0].arguments, [
    [
      {
        userId: "owner",
        kind: "ai",
        amount: -55_000,
        idempotencyKey: "ai:run:1:credit",
      },
    ],
  ])
})

test("normal, refused and stopped turns need no ledger writes", async (t) => {
  const record = t.mock.fn(async () => {})
  for (const outcome of [
    { stopped: false, refused: false, finishReason: "stop" },
    { stopped: false, refused: true },
    { stopped: true, refused: false },
  ]) {
    const state = createTurnCredit()
    const turn = { ...failed, failed: turnFailed(outcome) }
    await settleTurnCredit(state, turn, record, "receipt")
    await settleTurnCredit(state, turn, record, "completion")
    assert.equal(state.credited, 0)
  }
  assert.equal(record.mock.callCount(), 0)
})

test("completion retries an unacknowledged write with the original credit", async (t) => {
  const state = createTurnCredit()
  const record = t.mock.fn(async () => {})
  record.mock.mockImplementationOnce(async () => {
    throw new Error("offline")
  })
  await assert.rejects(
    settleTurnCredit(state, failed, record, "receipt"),
    /offline/
  )
  assert.equal(state.credited, 0)
  await settleTurnCredit(state, { ...failed, spent: 1 }, record, "completion")
  assert.equal(state.credited, failed.spent)
  assert.equal(record.mock.callCount(), 2)
  assert.deepEqual(
    record.mock.calls[0].arguments,
    record.mock.calls[1].arguments
  )
})

test("a thrown turn can recover even if only completion runs", async (t) => {
  const state = createTurnCredit()
  const record = t.mock.fn(async () => {})
  record.mock.mockImplementationOnce(async () => {
    throw new Error("offline")
  })
  await settleTurnCredit(state, failed, record, "completion")
  assert.equal(state.credited, failed.spent)
  assert.equal(record.mock.callCount(), 2)
})

test("permanent failure never claims a credit and stops after two attempts", async (t) => {
  const state = createTurnCredit()
  const record = t.mock.fn(async () => {
    throw new Error("offline")
  })
  await assert.rejects(
    settleTurnCredit(state, failed, record, "completion"),
    /offline/
  )
  await settleTurnCredit(state, failed, record, "completion")
  assert.equal(state.credited, 0)
  assert.equal(record.mock.callCount(), 2)
})

test("overlapping hooks share an outstanding write and only completion retries", async (t) => {
  const pending = Promise.withResolvers<void>()
  const state = createTurnCredit()
  const record = t.mock.fn(async () => {})
  record.mock.mockImplementationOnce(() => pending.promise)
  const receipt = settleTurnCredit(state, failed, record, "receipt")
  const completion = settleTurnCredit(state, failed, record, "completion")
  await Promise.resolve()
  assert.equal(record.mock.callCount(), 1)
  assert.equal(state.credited, 0)
  pending.reject(new Error("offline"))
  await assert.rejects(receipt, /offline/)
  await completion
  assert.equal(record.mock.callCount(), 2)
  assert.equal(state.credited, failed.spent)
})

test("a loop credits just its repeats once the owner is known, and a new turn starts fresh", async (t) => {
  const state = createTurnCredit()
  const record = t.mock.fn(async () => {})
  const loop = { ...failed, failed: false, repeated: 3 }
  await settleTurnCredit(
    state,
    { ...loop, userId: undefined },
    record,
    "receipt"
  )
  assert.equal(record.mock.callCount(), 0)
  assert.equal(state.credited, 0)
  await settleTurnCredit(state, loop, record, "completion")
  assert.equal(state.credited, 15_000)
  const next = createTurnCredit()
  await settleTurnCredit(
    next,
    { ...failed, usageKey: "ai:run:2" },
    record,
    "completion"
  )
  assert.equal(next.credited, failed.spent)
  assert.equal(record.mock.callCount(), 2)
  assert.deepEqual(record.mock.calls[1].arguments, [
    [
      {
        userId: "owner",
        kind: "ai",
        amount: -55_000,
        idempotencyKey: "ai:run:2:credit",
      },
    ],
  ])
})
