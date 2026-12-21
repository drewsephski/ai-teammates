import assert from "node:assert/strict"
import test from "node:test"

import { giftRoutineAvailability } from "../lib/gift-policy"
import {
  assertRoutineCapacity,
  selectChatMember,
  describeSchedule,
  lastSeriesDate,
  nextRunAt,
  routineRunMessageId,
  ROUTINE_RUN_MAX_MS,
  ROUTINE_RUN_START_GRACE_MS,
  reportedRoutineStatus,
  routineScheduleSchema,
  STOPPED_RUN_NOTIFY_MS,
  stoppedRunIsRecent,
  stuckRoutineRunVerdict,
  unattendedOrigin,
  zonedTime,
} from "../lib/routine-policy"

const daily = (time: string, days = [0, 1, 2, 3, 4, 5, 6]) =>
  routineScheduleSchema.parse({ kind: "daily", time, days })

test("a daily routine runs at the next matching wall-clock time in its zone", () => {
  // 2026-10-16 is a Friday. 13:00 UTC is 09:00 in New York (EDT).
  const after = new Date("2026-10-16T13:30:00Z")
  assert.equal(
    nextRunAt(daily("09:00"), "America/New_York", after)?.toISOString(),
    "2026-10-17T13:00:00.000Z"
  )
  assert.equal(
    nextRunAt(daily("10:00"), "America/New_York", after)?.toISOString(),
    "2026-10-16T14:00:00.000Z"
  )
})

test("a gift preview expires at the same local instant as its last question", () => {
  const series = {
    start: "2027-03-05",
    weeklyFrom: "2027-03-07",
    questions: ["One?", "Two?", "Three?"],
  }
  const schedule = { kind: "daily" as const, days: [0], series, time: "02:30" }
  const preview = { lastDate: lastSeriesDate(series), time: schedule.time }
  assert.equal(preview.lastDate, "2027-03-14")
  assert.equal(
    lastSeriesDate({ start: series.start, questions: ["One?"] }),
    series.start
  )
  // 02:30 is skipped on this Sunday in Chicago and resolves to 03:30.
  const cutoff = Date.parse("2027-03-14T08:30:00Z")
  for (const offset of [-1, 0, 1]) {
    const now = new Date(cutoff + offset)
    for (const zone of ["America/Chicago", "America/Los_Angeles"]) {
      const { upcoming, lastRun } = giftRoutineAvailability(preview, zone, now)
      assert.equal(upcoming, !!nextRunAt(schedule, zone, now))
      assert.equal(upcoming, offset < 0 || zone === "America/Los_Angeles")
      if (zone === "America/Chicago") assert.equal(lastRun?.getTime(), cutoff)
    }
  }
})

test("weekday routines skip the weekend", () => {
  const friday = new Date("2026-10-16T20:00:00Z")
  assert.equal(
    nextRunAt(
      daily("08:00", [1, 2, 3, 4, 5]),
      "Europe/London",
      friday
    )?.toISOString(),
    // Monday 19 Oct, 08:00 BST
    "2026-10-19T07:00:00.000Z"
  )
})

test("clock times follow daylight saving changes", () => {
  // New York leaves DST on 2026-11-01: 08:00 is 12:00 UTC before, 13:00 after
  const before = nextRunAt(
    daily("08:00"),
    "America/New_York",
    new Date("2026-10-31T13:00:00Z")
  )
  const afterChange = nextRunAt(
    daily("08:00"),
    "America/New_York",
    new Date("2026-11-01T12:30:00Z")
  )
  assert.equal(before?.toISOString(), "2026-11-01T13:00:00.000Z")
  assert.equal(afterChange?.toISOString(), "2026-11-01T13:00:00.000Z")
  // A time skipped by spring-forward lands just after the gap (03:30 EDT),
  // and a repeated one takes its first occurrence (01:30 EDT)
  assert.equal(
    zonedTime(
      { year: 2026, month: 3, day: 8 },
      2,
      30,
      "America/New_York"
    ).toISOString(),
    "2026-03-08T07:30:00.000Z"
  )
  assert.equal(
    zonedTime(
      { year: 2026, month: 11, day: 1 },
      1,
      30,
      "America/New_York"
    ).toISOString(),
    "2026-11-01T05:30:00.000Z"
  )
})

test("interval and one-off schedules", () => {
  const now = new Date("2026-10-16T10:00:00Z")
  assert.equal(
    nextRunAt({ kind: "interval", hours: 3 }, "UTC", now)?.toISOString(),
    "2026-10-16T13:00:00.000Z"
  )
  const once = { kind: "once" as const, at: "2026-10-17T09:00:00Z" }
  assert.equal(
    nextRunAt(once, "UTC", now)?.toISOString(),
    "2026-10-17T09:00:00.000Z"
  )
  assert.equal(nextRunAt(once, "UTC", new Date("2026-10-18T00:00:00Z")), null)
})

test("schedules are validated with second-person messages", () => {
  assert.throws(
    () => routineScheduleSchema.parse({ kind: "interval", hours: 0 }),
    /at most once an hour/
  )
  assert.throws(
    () =>
      routineScheduleSchema.parse({ kind: "daily", time: "25:00", days: [1] }),
    /Pick a time/
  )
  assert.deepEqual(
    (
      routineScheduleSchema.parse({
        kind: "daily",
        time: "08:00",
        days: [5, 1, 1],
      }) as { days: number[] }
    ).days,
    [1, 5]
  )
})

test("schedules read naturally", () => {
  assert.equal(
    describeSchedule(daily("08:00", [1, 2, 3, 4, 5]), "UTC"),
    "Weekdays at 8am"
  )
  assert.equal(describeSchedule(daily("17:30"), "UTC"), "Every day at 5:30pm")
  assert.equal(
    describeSchedule(daily("09:00", [1, 3]), "UTC"),
    "Mon, Wed at 9am"
  )
  assert.equal(
    describeSchedule({ kind: "interval", hours: 1 }, "UTC"),
    "Every hour"
  )
  assert.equal(
    describeSchedule({ kind: "interval", hours: 48 }, "UTC"),
    "Every 2 days"
  )
})

test("plan limits and unattended turn origins", () => {
  assert.doesNotThrow(() => assertRoutineCapacity("free", 0))
  assert.doesNotThrow(() => assertRoutineCapacity("free", 2))
  assert.throws(
    () => assertRoutineCapacity("free", 3),
    /free plan includes three routines/
  )
  assert.doesNotThrow(() => assertRoutineCapacity("paid", 49))
  assert.throws(() => assertRoutineCapacity("paid", 50))
  const id = routineRunMessageId("r1", new Date(0))
  assert.equal(unattendedOrigin(id), "routine")
  assert.equal(unattendedOrigin("brief_x"), "delegation")
  assert.equal(unattendedOrigin("approval_x_approve"), "approval")
  assert.equal(unattendedOrigin("task_x"), "task")
  assert.equal(unattendedOrigin("msg-123"), undefined)
})

test("a started run is closed only once its chat has nothing left running it", () => {
  const startedAt = new Date("2026-10-17T18:03:00Z")
  const at = (ms: number) => new Date(startedAt.getTime() + ms)
  // Just posted: the chat run may not be listed yet, whatever the lookup says
  for (const chatRunLive of [true, false, undefined])
    assert.equal(
      stuckRoutineRunVerdict(
        { startedAt, chatRunLive },
        at(ROUTINE_RUN_START_GRACE_MS - 1)
      ),
      "wait"
    )
  // The run that took the turn was cancelled, crashed or ran out of time
  assert.equal(
    stuckRoutineRunVerdict(
      { startedAt, chatRunLive: false },
      at(ROUTINE_RUN_START_GRACE_MS)
    ),
    "stopped"
  )
  // Still running, or Trigger.dev couldn't say: give it the longest a turn takes
  for (const chatRunLive of [true, undefined]) {
    assert.equal(
      stuckRoutineRunVerdict(
        { startedAt, chatRunLive },
        at(ROUTINE_RUN_MAX_MS - 1)
      ),
      "wait"
    )
    assert.equal(
      stuckRoutineRunVerdict(
        { startedAt, chatRunLive },
        at(ROUTINE_RUN_MAX_MS)
      ),
      "stopped"
    )
  }
  // The longest wait covers the chat task's one-hour maxDuration
  assert.ok(ROUTINE_RUN_MAX_MS > 3_600_000)
})

test("a stopped run that died long ago is closed without a push", () => {
  const startedAt = new Date("2026-10-17T18:03:00Z")
  const at = (ms: number) => new Date(startedAt.getTime() + ms)
  assert.equal(stoppedRunIsRecent(startedAt, at(ROUTINE_RUN_MAX_MS)), true)
  assert.equal(
    stoppedRunIsRecent(startedAt, at(STOPPED_RUN_NOTIFY_MS - 1)),
    true
  )
  assert.equal(stoppedRunIsRecent(startedAt, at(STOPPED_RUN_NOTIFY_MS)), false)
})

test("a turn that reported but never recorded its outcome is read from its report", () => {
  assert.equal(reportedRoutineStatus("work_finished"), "completed")
  assert.equal(reportedRoutineStatus("question_asked"), "blocked")
  assert.equal(reportedRoutineStatus("work_failed"), "failed")
  // Not a turn's own end-of-turn report
  assert.equal(reportedRoutineStatus("approval_requested"), undefined)
  assert.equal(reportedRoutineStatus("routine_started"), undefined)
})

test("routine identity preserves timed IDs and exact event roots", async () => {
  const { parseRoutineRunIdentity } = await import("../lib/routine-policy")
  const time = new Date("2026-11-02T12:00:00Z")
  const timed = routineRunMessageId("with_underscores", time)
  assert.deepEqual(parseRoutineRunIdentity(timed), {
    runId: timed,
    routineId: "with_underscores",
    scheduledAt: time,
  })
  const event = `routine_event_with_underscores_${"a1".repeat(16)}`
  assert.deepEqual(parseRoutineRunIdentity(`continue_3_${event}`), {
    runId: event,
    routineId: "with_underscores",
  })
  assert.equal(unattendedOrigin(event), "routine")
  for (const invalid of [
    undefined,
    "",
    "routine_event_x_bad",
    `routine_event_x_${"g".repeat(32)}`,
    `routine_event__${"a".repeat(32)}`,
  ])
    assert.equal(parseRoutineRunIdentity(invalid), undefined)
})

test("queued targets cannot fall back after a roster edit", () => {
  const members = [{ id: "first" }, { id: "target" }]
  assert.equal(selectChatMember(members), members[0])
  assert.equal(selectChatMember(members, "target"), members[1])
  assert.equal(selectChatMember(members, "first"), members[0])
  assert.equal(selectChatMember([]), undefined)
  assert.equal(selectChatMember(members, "unknown"), undefined)
  const queued = members.pop()!
  let calls = 0
  if (selectChatMember(members, queued.id)) calls++
  assert.equal(calls, 0)
})
