import "./helpers/dom"
import "./helpers/css.mjs"
import assert from "node:assert/strict"
import { afterEach, test } from "node:test"
import { cleanup, fireEvent, render } from "@testing-library/react"

Object.assign(window, {
  matchMedia: () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  }),
})
Object.assign(globalThis, {
  SVGElement: window.SVGElement,
  self: window,
  IntersectionObserver: class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
  requestAnimationFrame: (callback: FrameRequestCallback) =>
    setTimeout(() => callback(performance.now()), 16),
  cancelAnimationFrame: clearTimeout,
})
const { androidDownloadPath, iosAppStoreUrl } =
  await import("../lib/app-download")
const { default: GiftDemoPage } = await import("../app/gift/demo/page")

afterEach(cleanup)

test("the public gift can be unwrapped repeatedly without sign-in or redemption", async () => {
  const view = render(<GiftDemoPage />)
  for (let i = 0; i < 2; i++) {
    assert.ok(view.getByText(/Gift demo/))
    fireEvent.click(view.getByRole("button", { name: "Unwrap your gift" }))
    const replay = await view.findByRole(
      "button",
      { name: "Wrap it back up" },
      { timeout: 5000 }
    )
    assert.ok(view.getByText(/nothing to claim/))
    assert.equal(view.getAllByRole("button").length, 1)
    for (const [name, target] of [
      [/iPhone/, iosAppStoreUrl],
      [/Android/, androidDownloadPath],
      [/Explore Krafty/, "/"],
    ] as const) {
      assert.equal(
        view.getByRole("link", { name }).getAttribute("href"),
        target
      )
    }
    assert.equal(view.getAllByRole("link").length, 3)
    assert.equal(view.container.querySelector("form"), null)
    fireEvent.click(replay)
    await view.findByRole(
      "heading",
      { name: "A gift for you" },
      { timeout: 5000 }
    )
  }
})
