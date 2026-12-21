import { nursingCurriculum } from "./nursing-lessons"
import { occupationalTherapyCurriculum } from "./occupational-therapy-lessons"
import { zonedParts } from "./routine-policy"

const curricula = {
  nursing: nursingCurriculum,
  "occupational-therapy": occupationalTherapyCurriculum,
}

type Lesson = keyof typeof curricula

export function giftLesson(lesson: Lesson, at: Date, timezone: string) {
  const { year, month, day, weekday } = zonedParts(at, timezone)
  const { topic, tips } = curricula[lesson][weekday]
  // Count local calendar weeks from a Sunday, independent of DST and retries.
  const week = Math.floor(
    (Date.UTC(year, month - 1, day) - Date.UTC(1970, 0, 4)) / (7 * 86_400_000)
  )
  const tip = tips[((week % tips.length) + tips.length) % tips.length]
  const label = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    weekday: "long",
  }).format(at)
  return { topic, tip, displayPrompt: `${label} · ${topic}\n\n${tip}` }
}

export function giftLessonMessage(
  lesson: Lesson,
  routine: { title: string; prompt: string; timezone: string },
  scheduledAt: Date
) {
  const { topic, displayPrompt } = giftLesson(
    lesson,
    scheduledAt,
    routine.timezone
  )
  return {
    displayPrompt,
    text: [
      `Scheduled routine "${routine.title}". The learner already sees today’s tip above your card:`,
      displayPrompt,
      routine.prompt,
      `Test only this habit in a new fictional scenario about ${topic}. Call askUser directly with one question and exactly three short, distinct choices. Don’t repeat the tip or reveal the answer. Wait for the learner’s reply.`,
    ].join("\n\n"),
  }
}
