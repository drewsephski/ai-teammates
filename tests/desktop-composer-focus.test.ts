import "./helpers/dom"
import assert from "node:assert/strict"
import { setTimeout as delay } from "node:timers/promises"
import { test } from "node:test"
import { applyDesktopInputAccess } from "../lib/computer-control-policy"

test("a control poll while typing preserves composer focus, caret and draft", async () => {
  const composer = document.createElement("textarea")
  const screen = document.createElement("button")
  const viewer = { viewOnly: false, focus: () => screen.focus() }
  document.body.append(composer, screen)
  try {
    composer.focus()
    composer.value = "Keep draft"
    composer.setSelectionRange(4, 4)

    const poll = delay(1).then(() => applyDesktopInputAccess(viewer, true))
    composer.setRangeText(" this", 4, 4, "end")
    await poll

    assert.equal(viewer.viewOnly, false)
    assert.equal(document.activeElement, composer)
    assert.equal(composer.selectionStart, 9)
    assert.equal(composer.selectionEnd, 9)
    assert.equal(composer.value, "Keep this draft")
  } finally {
    composer.remove()
    screen.remove()
  }
})
