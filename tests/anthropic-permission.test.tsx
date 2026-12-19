import "./helpers/dom"
import assert from "node:assert/strict"
import { afterEach, test } from "node:test"
import { act, cleanup, fireEvent, render } from "@testing-library/react"
import { AnthropicPermission } from "../components/anthropic-permission"
import type { AIConsent } from "../lib/ai-consent"

Object.defineProperty(globalThis, "self", { configurable: true, value: window })

afterEach(cleanup)

test("sharing requires an explicit choice and withdrawal clears the version", async () => {
  const choices: AIConsent[] = []
  const saveAction = async (input: AIConsent) => {
    choices.push(input)
    return input
  }
  const view = render(
    <AnthropicPermission allowed={false} saveAction={saveAction} />
  )
  assert.equal(choices.length, 0)
  await act(async () => {
    fireEvent.click(view.getByRole("button", { name: /Allow sharing/ }))
  })
  view.rerender(<AnthropicPermission allowed saveAction={saveAction} />)
  await act(async () => {
    fireEvent.click(view.getByRole("button", { name: /Withdraw/ }))
  })
  assert.deepEqual(choices, [{ version: 3 }, { version: null }])
})

test("missing and failed permission checks never imply an accepted choice", async () => {
  const saveAction = async () => {
    throw Error("private detail")
  }
  const view = render(
    <AnthropicPermission allowed={null} saveAction={saveAction} />
  )
  assert.equal(view.queryByRole("button"), null)
  view.rerender(<AnthropicPermission allowed={false} saveAction={saveAction} />)
  await act(async () => {
    fireEvent.click(view.getByRole("button"))
  })
  assert.match(view.getByRole("alert").textContent ?? "", /try again/)
  assert.ok(view.getByRole("button", { name: /Allow sharing/ }))
  assert.doesNotMatch(view.container.textContent ?? "", /private detail/)
})
