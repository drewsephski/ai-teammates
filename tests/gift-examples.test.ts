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

test("all personal jobs have distinct, relevant samples even with shared routines", () => {
  const cases = [
    ["news over coffee", "Morning paper", /rail line/, /quieter trains/],
    ["shopping and lunch with friends", "Plan lunch", /two shops/, /Who’s in/],
    ["a second opinion on a sale", "Check a sale", /\$4/, /returns/],
    [
      "Lake Michigan salmon and Bears football",
      "Fish & kickoff",
      /salmon report/,
      /10 a.m./,
    ],
    [
      "markets and the future of technology",
      "Market week",
      /Nasdaq/,
      /check-in/,
    ],
    ["a personal reading list", "Pick a read", /Great Lakes/, /Hemingway/],
    ["a new kitchen experiment", "Try a dish", /kimchi/, /crust/],
    ["Houston weekend adventures", "Houston quest", /Houston/, /AI/],
    ["chess, stocks and new tech", "Spot a fork", /knight check/, /c7/],
    ["thrift finds and sale days", "Thrift hunt", /crewneck/, /\$12/],
    ["cats and comedy", "Cat headlines", /Satire/, /sleep on it/],
    ["first nursing job prep", "Interview prep", /feedback/, /instructor/],
    ["college cheer scouting", "Compare cheer", /tryouts/, /squad/],
    ["cheer video ideas", "Film a reel", /bow/, /navy and orange/],
    [
      "getting school stuff over with",
      "Start homework",
      /five-minute timer/,
      /paragraph/,
    ],
    [
      "COBOL, JCL and SQL code review",
      "Decode COBOL",
      /12,345\.67/,
      /numeric\(7,2\)/,
    ],
    [
      "Data analysis and migration checks",
      "Find lost rows",
      /identical after conversion/,
      /HAVING count/,
    ],
    [
      "Cloud data tutor, ten minutes a week",
      "Postgres quiz",
      /COPY/,
      /bookshelf/,
    ],
  ] as const
  const bots = cases.map(([job], index) => ({
    name: "Same name",
    avatar: `blob:cloud:${index % 10}`,
    job,
    routine:
      index % 3 === 2
        ? { title: "Sunday debate", weeks: 26 }
        : { title: "Weekly update" },
  }))
  const samples = giftExamples(bots)
  assert.equal(samples.length, cases.length)
  for (const field of [
    "label",
    "prompt",
    "reply",
    "followUp",
    "revised",
  ] as const)
    assert.equal(
      new Set(samples.map((task) => task[field])).size,
      cases.length,
      field
    )
  for (const [i, [job, label, reply, revised]] of cases.entries()) {
    const task = samples[i]
    assert.equal(task.label, label, job)
    assert.match(task.reply, reply)
    assert.match(task.revised, revised)
    assert.equal(task.avatar, bots[i].avatar)
    assert.equal(task.name, bots[i].name)
    assert.deepEqual(
      giftExamples([{ ...bots[i], job: ` ${job.toUpperCase()}. ` }]),
      [task]
    )
  }
})
