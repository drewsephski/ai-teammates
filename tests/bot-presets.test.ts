import assert from "node:assert/strict"
import { test } from "node:test"
import { parseBotAvatar } from "../lib/bot-avatar"
import { botPresets } from "../lib/bot-presets"

test("starter avatars have distinct shapes and spread repeated colors apart", () => {
  const shapes = new Set<string>()
  const recentColors: string[] = []
  for (const preset of botPresets) {
    const avatar = parseBotAvatar(preset.avatar)
    assert.ok(avatar, preset.id)
    assert.ok(!shapes.has(avatar.shape), `${preset.id} repeats a shape`)
    assert.ok(
      !recentColors.includes(avatar.color),
      `${preset.id} repeats a recent color`
    )
    shapes.add(avatar.shape)
    recentColors.push(avatar.color)
    if (recentColors.length > 6) recentColors.shift()
  }
})

test("advanced presets preserve bounded configuration and carry authentication and action guidance into the real bot", () => {
  for (const preset of botPresets) {
    assert.ok(preset.instructions.length <= 4000)
    assert.match(preset.instructions, /end-to-end work/)
    assert.match(preset.instructions, /connected-app APIs/)
    assert.match(preset.instructions, /sign in themselves in the live Desktop/)
    assert.match(
      preset.instructions,
      /A connection grants access, not permission/
    )
    assert.match(preset.prompt, /connect|sign in/)
    assert.ok(preset.suggestedApps.length > 0)
  }
})

test("client-work presets prepare messages for approval and never invent terms", () => {
  for (const id of ["follow-up", "scope"]) {
    const preset = botPresets.find((preset) => preset.id === id)
    assert.ok(preset, id)
    assert.match(preset.instructions, /approval/)
    assert.match(preset.instructions, /Never invent/)
    assert.match(preset.instructions, /scheduleRoutine/)
    assert.ok(preset.suggestedApps.some((app) => app === "Gmail"))
  }
})

test("property presets work from public data and leave contact and publishing to the person", () => {
  const roofRadar = botPresets.find((preset) => preset.id === "roof-radar")
  assert.ok(roofRadar)
  assert.match(roofRadar.instructions, /never invent a storm or a score/)
  assert.match(roofRadar.instructions, /never contact homeowners/)
  assert.match(roofRadar.instructions, /never claim a roof is damaged/)
  assert.match(roofRadar.instructions, /scheduleRoutine/)

  const flyIn = botPresets.find((preset) => preset.id === "fly-in")
  assert.ok(flyIn)
  assert.match(flyIn.instructions, /confirm it sits on the right building/)
  assert.match(flyIn.instructions, /not Google Earth or drone footage/)
  assert.match(flyIn.instructions, /never publish or post the video/)
})

test("the competitor preset reads public reviews and social data and never posts or invents", () => {
  const rival = botPresets.find((preset) => preset.id === "competitor-reviews")
  assert.ok(rival)
  assert.match(rival.summary, /what customers hate about your competitors/)
  assert.match(rival.instructions, /readReviews/)
  assert.match(rival.instructions, /readSocialMedia/)
  assert.match(rival.instructions, /maxRating 2/)
  assert.match(
    rival.instructions,
    /never invent a review, a quote, a rating or a count/
  )
  assert.match(rival.instructions, /never post, reply, review or message/)
  assert.match(rival.instructions, /never collect their contact details/)
  assert.match(rival.instructions, /other bots can work from it/)
  assert.match(rival.instructions, /scheduleRoutine/)
})
