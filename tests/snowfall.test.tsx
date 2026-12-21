import "./helpers/dom"
import "./helpers/css.mjs"
import assert from "node:assert/strict"
import { afterEach, test } from "node:test"
import { act, cleanup, fireEvent, render } from "@testing-library/react"

import { Snowfall, SnowToggle } from "../components/snowfall"

Object.assign(globalThis, { SVGElement: window.SVGElement, self: window })
Object.assign(window, {
  matchMedia: () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  }),
})
Object.defineProperty(document, "hidden", { configurable: true, value: false })

afterEach(() => {
  cleanup()
  window.localStorage.clear()
})

function Dashboard({ sidebar = true }: { sidebar?: boolean }) {
  return (
    <>
      {sidebar && <SnowToggle />}
      <Snowfall />
    </>
  )
}

test("snow is opt-in, survives closing the sidebar and remembers both choices", () => {
  const view = render(<Dashboard />)
  const toggle = () => view.getByRole("button", { name: "Let it snow" })
  const snow = () => document.querySelector('[data-slot="snowfall"]')
  assert.equal(toggle().getAttribute("aria-pressed"), "false")
  assert.equal(snow(), null)
  fireEvent.click(toggle())
  assert.equal(toggle().getAttribute("aria-pressed"), "true")
  assert.equal(snow()?.getAttribute("aria-hidden"), "true")
  assert.ok(snow()?.querySelector("svg"))
  view.rerender(<Dashboard sidebar={false} />)
  assert.ok(snow())
  view.unmount()

  const next = render(<Dashboard />)
  assert.ok(snow())
  fireEvent.click(next.getByRole("button", { name: "Let it snow" }))
  assert.equal(snow(), null)
  next.unmount()
  render(<Dashboard />)
  assert.equal(snow(), null)
})

test("snow follows changes from another tab", () => {
  const view = render(<Dashboard />)
  const button = view.getByRole("button", { name: "Let it snow" })
  for (const value of ["true", "false"]) {
    window.localStorage.setItem("krafty-snow", value)
    act(() => {
      window.dispatchEvent(
        new window.StorageEvent("storage", { key: "krafty-snow" })
      )
    })
    assert.equal(button.getAttribute("aria-pressed"), value)
  }
})

test("snow can still be stopped when storage is full", (t) => {
  window.localStorage.setItem("krafty-snow", "true")
  const view = render(<Dashboard />)
  const button = view.getByRole("button", { name: "Let it snow" })
  const write = t.mock.method(window.Storage.prototype, "setItem", () => {
    throw new Error("Quota exceeded")
  })
  fireEvent.click(button)
  assert.equal(button.getAttribute("aria-pressed"), "false")
  write.mock.restore()
  fireEvent.click(button)
  assert.equal(button.getAttribute("aria-pressed"), "true")
})

test("the homepage navigation and workspace share one snow preference", async () => {
  const { BotNavigation } = await import("../components/landing/bot/navigation")
  const view = render(
    <>
      <Snowfall className="home-snow" />
      <BotNavigation workspaceHref="/workspace">
        <SnowToggle />
      </BotNavigation>
    </>
  )
  fireEvent.click(view.getByRole("button", { name: "Let it snow" }))
  assert.ok(view.container.querySelector(".home-snow"))
  view.rerender(<Dashboard />)
  assert.equal(view.container.querySelector(".home-snow"), null)
  assert.equal(
    view.container.querySelectorAll('[data-slot="snowfall"]').length,
    1
  )
  const toggle = view.getByRole("button", { name: "Let it snow" })
  assert.equal(toggle.getAttribute("aria-pressed"), "true")
  fireEvent.click(toggle)
  assert.equal(view.container.querySelector('[data-slot="snowfall"]'), null)
})
