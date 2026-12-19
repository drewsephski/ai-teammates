import assert from "node:assert/strict"
import { test } from "node:test"
import { findStartingRole } from "../lib/bot-templates"
import {
  answersSchema,
  jobs,
  setupBot,
  setupSchedule,
  siteSchema,
  suggestedSlugs,
  type SetupAnswers,
} from "../lib/quick-setup"

const answers: SetupAnswers = {
  job: "inbox",
  custom: "",
  role: "developer",
  apps: [],
  sites: [],
  frequency: "ask",
  style: "short",
}

test("each job has a valid template or a custom task", () => {
  for (const job of Object.keys(jobs) as SetupAnswers["job"][]) {
    const input = { ...answers, job, custom: "Track GitHub issues" }
    const bot = setupBot(input)
    assert.ok(bot.instructions.length > 80)
    assert.ok(bot.avatar)
    assert.ok(suggestedSlugs(job, input.custom).length >= 3)
    if (job === "custom") {
      assert.equal(bot.job, input.custom)
      assert.match(bot.instructions, /Track GitHub issues/)
      assert.equal(suggestedSlugs(job, input.custom)[0], "github")
    }
  }
  assert.equal(
    setupBot(answers).name,
    findStartingRole("email-assistant")?.name
  )
  assert.equal(
    setupBot({ ...answers, job: "release" }).name,
    findStartingRole("code")?.name
  )
  assert.equal(
    setupBot({ ...answers, job: "research" }).name,
    findStartingRole("research")?.name
  )
  assert.equal(
    answersSchema.safeParse({ ...answers, job: "custom" }).success,
    false
  )
})

test("tailoring changes the inbox steps without changing the job or inheriting Gmail", () => {
  const tailored = setupBot({
    ...answers,
    apps: [
      { name: "Outlook", slug: "outlook", noAuth: false },
      { name: "Custom CRM", slug: "custom_crm", noAuth: false },
    ],
    sites: ["https://portal.example.org"],
    style: "drafts",
  })
  assert.equal(tailored.job, setupBot(answers).job)
  assert.match(tailored.instructions, /unread threads.*Outlook, Custom CRM/)
  assert.doesNotMatch(tailored.instructions, /Gmail/)
  assert.match(
    tailored.instructions,
    /portal.example.org.*cloud computer's browser.*sign in there myself/
  )
  assert.match(tailored.instructions, /approval/)
  assert.equal(siteSchema.safeParse("javascript:alert(1)").success, false)
  assert.equal(
    siteSchema.safeParse("https://me:password@example.org").success,
    false
  )
  assert.deepEqual(setupSchedule("friday"), {
    kind: "daily",
    days: [5],
    time: "16:00",
  })
  assert.equal(setupSchedule("ask"), undefined)
})
