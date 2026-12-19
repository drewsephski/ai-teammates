import assert from "node:assert/strict"
import { test } from "node:test"
import { botPresets } from "@/lib/bot-presets"
import { botTemplates } from "@/lib/bot-templates"
import { giftExamples } from "@/lib/gift-examples"

test("each built-in gift role has a distinct sample and keeps its bot identity", () => {
  const roles = [...botPresets, ...botTemplates]
  const samples = giftExamples(roles)
  assert.deepEqual(
    samples.map(({ name, avatar }) => [name, avatar]),
    roles.map(({ name, avatar }) => [name, avatar])
  )
  assert.equal(new Set(samples.map((task) => task.prompt)).size, roles.length)
  for (const task of samples) {
    assert.notEqual(task.label, "Get started", task.name)
    assert.notEqual(task.reply, task.revised)
  }
})

test("a solo market bot offers a brief, a fund comparison and an earnings example", () => {
  const bot = {
    name: "Ticker",
    avatar: "blob:cloud:4",
    job: "AI stocks and tech funds",
  }
  const samples = giftExamples([bot])
  assert.deepEqual(
    samples.map((task) => task.label),
    ["Morning brief", "Compare funds", "Read earnings"]
  )
  assert.ok(
    samples.every(
      (task) => task.name === bot.name && task.avatar === bot.avatar
    )
  )
  assert.equal(giftExamples([bot, bot]).length, 2)
  assert.equal(giftExamples([bot]).length, 3)
})

test("specific tasks win over broad descriptions, with a personalized fallback", () => {
  const bot = { name: "Ari", avatar: "blob:blob:5", job: "Travel planner" }
  const samples = giftExamples([
    bot,
    { ...bot, job: "Researcher", routine: { title: "Fishing forecast" } },
    { ...bot, job: "Stained glass workshop" },
  ])
  assert.deepEqual(
    samples.map((task) => task.label),
    ["Plan a trip", "Plan a fishing trip", "Get started"]
  )
  assert.match(samples[2].prompt, /Stained glass workshop/)
  assert.match(samples[2].revised, /Stained glass workshop/)
})
