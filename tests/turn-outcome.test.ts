import assert from "node:assert/strict"
import test from "node:test"
import {
  turnActivityIdentity,
  enqueueContinuation,
  turnReport,
} from "../lib/turn-outcome"

type Facts = Parameters<typeof turnReport>[0]
const report = (facts: Partial<Facts>) =>
  turnReport({
    failed: false,
    refused: false,
    stopped: false,
    approvalRequested: false,
    waitingForPerson: false,
    teamAction: false,
    budget: null,
    credited: 0,
    accountingFailed: false,
    spendCapReached: false,
    lastFinishReason: "tool-calls",
    continuation: "limit",
    ...facts,
  })

test("an unfinished task never reports success at a cap or after Stop", () => {
  for (const [facts, expected] of [
    [{}, /continuation limit/],
    [{ stopped: true, lastFinishReason: "stop" }, /You stopped/],
    [{ continuation: "unavailable" }, /check the remaining/],
    [{ continuation: "exhausted" }, /enough allowance/],
    [{ spendCapReached: true, continuation: "none" }, /enough allowance/],
    [{ accountingFailed: true, spendCapReached: true }, /confirm usage/],
    [{ refused: true }, /AI allowance/],
    [{ failed: true }, /wrong/],
    [{ stop: "loop" }, /repeating/],
    [{ computerBusy: "Scout" }, /Scout/],
  ] as const) {
    const result = report(facts)!
    assert.equal(result.outcome.status, "failed")
    assert.equal(result.notice?.kind, "work_failed")
    assert.match(result.outcome.detail!, expected)
    assert.doesNotMatch(result.notice?.title ?? "", /finished/)
    assert.ok(result.notice?.body)
  }
})

test("approval suppression, questions, secrets, takeover and budget stay actionable", () => {
  const approval = report({ approvalRequested: true, failed: true })!
  assert.equal(approval.notice, undefined)
  assert.equal(approval.outcome.status, "blocked")
  for (const facts of [
    { question: "Which day?" },
    { secret: { label: "API key", description: "For access" } },
    { waitingForPerson: true },
  ]) {
    const result = report(facts)!
    assert.equal(result.outcome.status, "blocked")
    assert.equal(result.notice?.kind, "question_asked")
  }
  const limit = report({ stop: "budget", budget: 500000 })!
  assert.equal(limit.outcome.status, "blocked")
  assert.equal(limit.notice?.kind, "work_failed")
})

test("finished text at the boundary and intentional team actions are complete", () => {
  for (const facts of [
    { lastFinishReason: "stop", spendCapReached: true },
    { teamAction: true },
  ]) {
    const result = report(facts)!
    assert.equal(result.outcome.status, "completed")
    assert.equal(result.notice?.kind, "work_finished")
  }
})

test("only a successfully queued continuation defers reporting", async () => {
  let failures = 0
  for (const point of ["key", "trigger", "queued"]) {
    const continuation = await enqueueContinuation(
      async () => {
        if (point === "key") throw Error("key")
        if (point === "trigger") throw Error("trigger")
      },
      () => {
        failures++
      }
    )
    const result = report({ continuation })
    if (point === "queued") assert.equal(result, undefined)
    else {
      assert.equal(result?.notice?.kind, "work_failed")
      assert.match(result!.outcome.detail!, /queue/)
    }
  }
  assert.equal(failures, 2)
})

test("activity retains the resolved routine origin independently from the turn", () => {
  const root = "routine_example_1800000000000"
  for (const origin of [root, "continue_2_" + root])
    assert.deepEqual(turnActivityIdentity(origin, "run", 4), {
      routineRunId: root,
      dedupeKey: "turn:run:4",
    })
  assert.equal(
    turnActivityIdentity("approval_unresolved", "run", 4).routineRunId,
    undefined
  )
  assert.equal(turnActivityIdentity("manual", "run", 1).routineRunId, undefined)
})
