import assert from "node:assert/strict"
import { test } from "node:test"
import { nursingLesson } from "../lib/nursing-lessons"
import {
  giftScheduleSchema,
  routineScheduleSchema,
} from "../lib/routine-policy"

const topics = [
  "Learning from feedback",
  "Handoffs",
  "Patient communication",
  "Interview stories",
  "Teamwork",
  "Comparing units and nurse residencies",
  "Shift organization",
]

test("each local day gets its own topic and eight distinct weekly tips across DST", () => {
  const tips = new Set<string>()
  // Start a week before the US fall clock change.
  for (let index = 0; index < 56; index++) {
    const due = new Date(Date.UTC(2026, 9, 25 + index, 14))
    const lesson = nursingLesson(due, "America/Chicago")
    assert.equal(lesson.topic, topics[index % 7])
    assert.ok(lesson.tip.trim())
    assert.ok(lesson.displayPrompt.endsWith("\n\n" + lesson.tip))
    tips.add(lesson.tip)
  }
  assert.equal(tips.size, 56)
})

test("the same instant can be different lessons, but retrying the same date never advances it", () => {
  const at = new Date("2026-12-21T15:00:00Z")
  const monday = nursingLesson(at, "America/Chicago")
  const tuesday = nursingLesson(at, "Asia/Tokyo")
  assert.match(monday.displayPrompt, /^Monday · Handoffs\n\n/)
  assert.match(tuesday.displayPrompt, /^Tuesday · Patient communication\n\n/)
  assert.deepEqual(
    nursingLesson(new Date("2026-12-22T05:59Z"), "America/Chicago"),
    monday
  )
  assert.deepEqual(
    nursingLesson(new Date("2026-12-22T06:00Z"), "America/Chicago"),
    tuesday
  )
  assert.deepEqual(
    nursingLesson(new Date("2026-03-08T07:55Z"), "America/Chicago"),
    nursingLesson(new Date("2026-03-08T08:05Z"), "America/Chicago")
  )
})

test("only an explicit gift lesson opts in and a weekly series cannot also deliver a quiz", () => {
  const daily = { kind: "daily", days: [1], time: "08:00" }
  const lesson = { ...daily, lesson: "nursing" }
  assert.deepEqual(giftScheduleSchema.parse(lesson), lesson)
  assert.deepEqual(routineScheduleSchema.parse(lesson), daily)
  assert.throws(() =>
    giftScheduleSchema.parse({ ...lesson, lesson: "unknown" })
  )
  assert.throws(() =>
    giftScheduleSchema.parse({
      ...lesson,
      series: { start: "2026-12-21", questions: ["Why?"] },
    })
  )
})
