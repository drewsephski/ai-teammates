import "./helpers/dom"
import assert from "node:assert/strict"
import { afterEach, test } from "node:test"
import { act, cleanup, fireEvent, render } from "@testing-library/react"

import {
  ChatGPTPreferences,
  ConnectChatGPT,
} from "../components/chatgpt-preferences"
import type { ChatGPTPreference } from "../db/schema"
import type { ChatGPTStatus } from "../lib/chatgpt-connection"

Object.defineProperty(globalThis, "self", { configurable: true, value: window })
afterEach(cleanup)

const active: ChatGPTStatus = {
  available: true,
  planAvailable: true,
  authorized: true,
  enabled: true,
  connected: true,
  hasCredentials: true,
  needsReconnect: false,
  email: null,
  name: null,
  model: null,
}

function preferences(status: ChatGPTStatus) {
  const saves: ChatGPTPreference[] = []
  let disconnected = false
  const view = render(
    <ChatGPTPreferences
      status={status}
      listAction={async () => ({
        ok: true,
        models: [{ id: "test", name: "Test model" }],
      })}
      saveAction={async (values) => {
        saves.push(values)
        return { ok: true, ...values }
      }}
      disconnectAction={async () => {
        disconnected = true
        return { revoked: true }
      }}
    />
  )
  return { view, saves, disconnected: () => disconnected }
}

test("saving a catalog selection and disconnecting require separate actions", async () => {
  const { view, saves, disconnected } = preferences(active)
  const save = view.getByRole("button", { name: "Save preference" })
  assert.ok(save.hasAttribute("disabled"))
  await act(async () => {
    fireEvent.click(view.getByText("Load models"))
  })
  assert.ok(view.getByRole("option", { name: "Test model" }))
  fireEvent.change(view.getByRole("combobox"), { target: { value: "test" } })
  await act(async () => {
    fireEvent.click(save)
  })
  assert.deepEqual(saves, [{ enabled: true, model: "test" }])
  assert.equal(disconnected(), false)
  await act(async () => {
    fireEvent.click(view.getByText("Disconnect plan"))
  })
  assert.equal(disconnected(), true)
})

test("a blocked plan can switch back to Krafty AI without a catalog", async () => {
  const { view, saves } = preferences({
    ...active,
    needsReconnect: true,
    authorized: false,
    hasCredentials: false,
    planAvailable: false,
  })
  assert.equal(view.queryByRole("combobox"), null)
  fireEvent.click(view.getByRole("switch"))
  await act(async () => {
    fireEvent.click(view.getByText("Save preference"))
  })
  assert.deepEqual(saves, [{ enabled: false, model: null }])
})

test("linking starts only on a click with a same-origin POST", async (t) => {
  const requests: string[] = []
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    requests.push(`${init.method} ${url}`)
    assert.equal(init.redirect, "error")
    return Response.json({ error: "unavailable" }, { status: 503 })
  })
  const view = render(
    <ConnectChatGPT authorized={false} label="Connect ChatGPT plan" />
  )
  const button = view.getByRole("button", { name: "Connect ChatGPT plan" })
  assert.deepEqual(requests, [])
  await act(async () => {
    fireEvent.click(button)
  })
  assert.deepEqual(requests, ["POST /api/chatgpt/start"])
  assert.equal(button.hasAttribute("disabled"), false)
})
