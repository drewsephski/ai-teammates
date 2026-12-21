import assert from "node:assert/strict"
import { test } from "node:test"
import { giftLesson } from "../lib/gift-lessons"
import {
  giftScheduleSchema,
  routineScheduleSchema,
} from "../lib/routine-policy"

const topics = {
  nursing: [
    "Learning from feedback",
    "Handoffs",
    "Patient communication",
    "Interview stories",
    "Teamwork",
    "Comparing units and nurse residencies",
    "Shift organization",
  ],
  "occupational-therapy": [
    "Explaining occupational therapy",
    "What matters to the person",
    "Breaking down an activity",
    "Everyday environments",
    "Adapting a task",
    "Comparing OT programs",
    "OT interview practice",
  ],
}

for (const kind of ["nursing", "occupational-therapy"] as const) {
  test(`${kind} gives each local day its own topic and eight distinct weekly tips across DST`, () => {
    const tips = new Set<string>()
    // Start a week before the US fall clock change.
    for (let index = 0; index < 56; index++) {
      const due = new Date(Date.UTC(2026, 9, 25 + index, 14))
      const lesson = giftLesson(kind, due, "America/Chicago")
      assert.equal(lesson.topic, topics[kind][index % 7])
      assert.ok(lesson.tip.trim())
      assert.ok(lesson.displayPrompt.endsWith("\n\n" + lesson.tip))
      if (kind === "occupational-therapy")
        assert.doesNotMatch(
          lesson.displayPrompt,
          /nurs|\bRN\b|residency|preceptor/i
        )
      tips.add(lesson.tip)
    }
    assert.equal(tips.size, 56)
  })
}

test("the same instant can be different lessons, but retrying the same date never advances it", () => {
  const at = new Date("2026-12-21T15:00:00Z")
  const monday = giftLesson("nursing", at, "America/Chicago")
  const tuesday = giftLesson("nursing", at, "Asia/Tokyo")
  assert.match(monday.displayPrompt, /^Monday · Handoffs\n\n/)
  assert.match(tuesday.displayPrompt, /^Tuesday · Patient communication\n\n/)
  assert.deepEqual(
    giftLesson("nursing", new Date("2026-12-22T05:59Z"), "America/Chicago"),
    monday
  )
  assert.deepEqual(
    giftLesson("nursing", new Date("2026-12-22T06:00Z"), "America/Chicago"),
    tuesday
  )
  assert.deepEqual(
    giftLesson("nursing", new Date("2026-03-08T07:55Z"), "America/Chicago"),
    giftLesson("nursing", new Date("2026-03-08T08:05Z"), "America/Chicago")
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
