import "./helpers/dom"
import assert from "node:assert/strict"
import { afterEach, test } from "node:test"
import { StrictMode } from "react"
import {
  act,
  cleanup,
  fireEvent,
  render,
  waitFor,
} from "@testing-library/react"
import { ApprovalCard } from "../components/approval-card"
import { publicEmailDraft, stageEmailDraft } from "../lib/email-draft"
import { emailInput, emailTool } from "./helpers/email-draft"

afterEach(cleanup)

type Api = NonNullable<Parameters<typeof ApprovalCard>[0]["api"]>

const png = "data:image/png;base64,iVBORw0KGgo="

function setup(
  detail: Record<string, unknown>,
  decisions: string[] = [],
  props: {
    toolkit?: string
    onResume?: (inputSeq?: number) => void
    api?: Api
  } = {}
) {
  const api = {
    getApproval: async () => ({
      state: "pending",
      summary: "Submit the roster",
      toolkit: "notion",
      expiresAt: new Date(),
      emailDraft: undefined,
      kind: "app",
      hostname: null,
      action: null,
      alwaysAllowed: true,
      preview: null,
      ...detail,
    }),
    decideApproval: async (_id: string, decision: string) => {
      decisions.push(decision)
      return { ok: true, state: "approved", woke: true, inputSeq: 7 }
    },
    reviewApprovalBatch: async () => [{ id: "a" }, { id: "b" }],
    decideApprovalBatch: async () => ({ decided: 2, woke: true, inputSeq: 8 }),
    actOnEmailDraft: async () => {
      throw new Error("unused")
    },
  } as unknown as Api
  return render(
    <ApprovalCard
      approvalId="appr_1"
      summary="Submit the roster"
      api={api}
      {...props}
    />
  )
}

test("an app approval offers Approve, Always allow and Decline", async () => {
  const view = setup({})
  await waitFor(() => view.getByRole("button", { name: "Approve" }))
  assert.ok(view.getByRole("button", { name: "Always allow" }))
  assert.ok(view.getByRole("button", { name: "Decline" }))
})

test("Always allow is hidden when it would act as a plain approval", async () => {
  const view = setup({ alwaysAllowed: false })
  await waitFor(() => view.getByRole("button", { name: "Approve" }))
  assert.equal(view.queryByRole("button", { name: "Always allow" }), null)
})

test("a computer approval names the site and never offers Always allow", async () => {
  const view = setup(
    {
      kind: "computer",
      toolkit: "computer",
      hostname: "fantasy.espn.com",
      action: "submit",
      // Even if the server said it could, a computer step is one-off
      alwaysAllowed: true,
    },
    [],
    { toolkit: "computer" }
  )
  await waitFor(() => view.getByRole("button", { name: "Approve" }))
  assert.equal(view.queryByRole("button", { name: "Always allow" }), null)
  assert.ok(view.getByRole("button", { name: "Decline" }))
  assert.ok(view.getByText("Needs your approval · Submit · fantasy.espn.com"))
})

test("a computer approval shows the screenshot with the summary as its alt text", async () => {
  const view = setup({
    kind: "computer",
    hostname: "fantasy.espn.com",
    action: "submit",
    preview: png,
  })
  const image = await waitFor(() => {
    const found = view.container.querySelector("img")
    assert.ok(found)
    return found
  })
  assert.equal(image.getAttribute("src"), png)
  assert.equal(image.getAttribute("alt"), "Submit the roster")
  assert.ok(view.getByRole("button", { name: "Enlarge the screenshot" }))
})

test("a preview that is not an image data URL is never drawn", async () => {
  const view = setup({
    kind: "computer",
    hostname: "example.com",
    preview: "https://evil.example/pixel.png",
  })
  await waitFor(() => view.getByRole("button", { name: "Approve" }))
  assert.equal(view.container.querySelector("img"), null)
})

test("deciding sends the choice and settles the card", async () => {
  const decisions: string[] = []
  const view = setup({ kind: "computer", hostname: "example.com" }, decisions)
  fireEvent.click(await view.findByRole("button", { name: "Approve" }))
  await waitFor(() => view.getByText("Approved"))
  assert.deepEqual(decisions, ["approve"])
})

test("Approve, Always allow and Decline each attach the chat to the AI confirmation", async () => {
  for (const name of ["Approve", "Always allow", "Decline"]) {
    const cursors: (number | undefined)[] = []
    const view = setup({}, [], { onResume: (seq) => cursors.push(seq) })
    fireEvent.click(await view.findByRole("button", { name }))
    await waitFor(() => assert.deepEqual(cursors, [7]))
    view.unmount()
  }
})

test("a bulk decision attaches once to its combined confirmation", async () => {
  const cursors: (number | undefined)[] = []
  const view = setup({ batchId: "batch", batchPending: 2 }, [], {
    onResume: (seq) => cursors.push(seq),
  })
  fireEvent.click(await view.findByRole("button", { name: "Approve all 2" }))
  await waitFor(() => assert.deepEqual(cursors, [8]))
})

test("email Send and Discard attach to confirmations, while Save stays an unsent draft", async () => {
  const draft = publicEmailDraft(stageEmailDraft(emailTool, emailInput)!)!
  for (const action of ["send", "discard", "save"] as const) {
    const cursors: (number | undefined)[] = []
    const api = {
      getApproval: async () => ({ state: "pending", emailDraft: draft }),
      actOnEmailDraft: async () => ({
        ok: true,
        approval: {
          state:
            action === "send"
              ? "executed"
              : action === "discard"
                ? "denied"
                : "pending",
          emailDraft: draft,
        },
        woke: true,
        inputSeq: 9,
      }),
    } as unknown as Api
    const view = setup({}, [], { api, onResume: (seq) => cursors.push(seq) })
    await view.findByRole("form", { name: "Email draft" })
    if (action === "save")
      fireEvent.change(view.getByLabelText("Email body"), {
        target: { value: "Reviewed draft" },
      })
    fireEvent.click(
      await view.findByRole("button", {
        name:
          action === "send"
            ? "Send"
            : action === "discard"
              ? "Discard"
              : "Save",
      })
    )
    await waitFor(() =>
      action === "save"
        ? view.getByText("Changes saved")
        : assert.deepEqual(cursors, [9])
    )
    if (action === "save") assert.deepEqual(cursors, [])
    view.unmount()
  }
})

test("unsaved mail blocks bulk approval even from a sibling", async () => {
  const draft = publicEmailDraft(stageEmailDraft(emailTool, emailInput)!)!
  let calls = 0
  const api = {
    getApproval: async (id: string) => ({
      state: "pending",
      batchId: "dirty",
      batchPending: 2,
      emailDraft: id === "mail" ? draft : undefined,
    }),
    actOnEmailDraft: async () => new Promise(() => {}),
    reviewApprovalBatch: async () => [
      { id: "mail", emailDraft: draft },
      { id: "other" },
    ],
    decideApprovalBatch: async () => {
      calls++
      return { decided: 2, woke: true }
    },
  } as unknown as Api
  const view = render(
    <>
      <ApprovalCard approvalId="mail" summary="Mail" api={api} />
      <ApprovalCard approvalId="other" summary="Other" api={api} />
    </>
  )
  fireEvent.change(await view.findByLabelText("To"), {
    target: { value: "new@example.com" },
  })
  fireEvent.change(view.getByLabelText("Email body"), {
    target: { value: "Unsaved" },
  })
  const buttons = view.getAllByRole("button", { name: "Approve all 2" })
  assert.equal(buttons.length, 2)
  fireEvent.click(buttons[1])
  await waitFor(() =>
    assert.ok(buttons.every((b) => b.hasAttribute("disabled")))
  )
  assert.equal(calls, 0)
  fireEvent.click(view.getByRole("button", { name: "Save" }))
  await waitFor(() =>
    assert.ok(view.getByLabelText("To").hasAttribute("disabled"))
  )
  assert.ok(buttons.every((b) => b.hasAttribute("disabled")))
})

test("review shows saved email and submits only ids and revisions", async (t) => {
  for (const [key, value] of Object.entries({
    requestAnimationFrame: (fn: FrameRequestCallback) =>
      setTimeout(() => fn(0), 0),
    cancelAnimationFrame: clearTimeout,
    getComputedStyle: window.getComputedStyle.bind(window),
  })) {
    const prior = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { configurable: true, value })
    t.after(() => {
      if (prior) Object.defineProperty(globalThis, key, prior)
      else Reflect.deleteProperty(globalThis, key)
    })
  }
  const draft = publicEmailDraft(stageEmailDraft(emailTool, emailInput)!)!
  const calls: unknown[] = []
  const api = {
    getApproval: async () => ({
      state: "pending",
      batchId: "all",
      batchPending: 2,
    }),
    reviewApprovalBatch: async () => [
      { id: "mail", emailDraft: draft },
      { id: "other", summary: "Another request" },
    ],
    decideApprovalBatch: async (...args: unknown[]) => {
      calls.push(args)
      return { decided: 0, woke: false, refresh: true }
    },
  } as unknown as Api
  const view = setup({}, [], { api })
  fireEvent.click(await view.findByRole("button", { name: "Approve all 2" }))
  const confirm = await view.findByRole("button", {
    name: "Confirm 2 requests",
  })
  assert.ok(view.getByText("Another request"))
  assert.ok(view.getByText(draft.subject))
  assert.equal(calls.length, 0)
  fireEvent.click(confirm)
  await waitFor(() =>
    assert.deepEqual(calls, [
      [
        "all",
        "approve",
        [
          { id: "mail", revision: draft.revision },
          { id: "other", revision: null },
        ],
      ],
    ])
  )
})

function statusClock(t: import("node:test").TestContext) {
  const queue = new Map<number, () => void>()
  let id = 0
  const original = Object.getOwnPropertyDescriptor(document, "visibilityState")
  function visibility(value: string) {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value,
    })
    document.dispatchEvent(new window.Event("visibilitychange"))
  }
  visibility("visible")
  t.mock.method(window, "setTimeout", (fn: () => void) => {
    queue.set(++id, fn)
    return id
  })
  t.mock.method(window, "clearTimeout", (n: number) => queue.delete(n))
  t.after(() => {
    cleanup()
    if (original) Object.defineProperty(document, "visibilityState", original)
    else Reflect.deleteProperty(document, "visibilityState")
  })
  return {
    queue,
    visibility,
    tick: () =>
      act(async () => {
        const work = [...queue.values()]
        queue.clear()
        for (const fn of work) fn()
        await new Promise((resolve) => setImmediate(resolve))
      }),
  }
}

test("status reads group mounted cards, isolate clients, pause and catch up once", async (t) => {
  const clock = statusClock(t)
  const draft = publicEmailDraft(stageEmailDraft(emailTool, emailInput)!)!
  const calls: string[][] = []
  const otherCalls: string[][] = []
  let loads = 0
  let fail = false
  const gate = Promise.withResolvers<void>()
  let delay = true
  const make = (log: string[][]) =>
    ({
      getApproval: async (id: string) => {
        loads++
        return {
          state: "pending",
          batchId: id === "solo" ? null : id === "other" ? "other" : "batch",
          batchPending: 3,
          emailDraft: draft,
        }
      },
      approvalBatchStatus: async (_batch: string | null, ids: string[]) => {
        log.push(ids)
        if (delay) await gate.promise
        if (fail) throw Error("offline")
        return ids.map((id) => ({
          id,
          state: "pending",
          revision: draft.revision,
          batchPending: 3,
        }))
      },
    }) as unknown as Api
  const api = make(calls),
    second = make(otherCalls)
  const view = render(
    <StrictMode>
      {["a", "b", "c", "other", "solo"].map((id) => (
        <ApprovalCard key={id} approvalId={id} summary="Test" api={api} />
      ))}
      <ApprovalCard approvalId="a" summary="Other" api={second} />
    </StrictMode>
  )
  await waitFor(() =>
    assert.equal(view.getAllByLabelText("Email body").length, 6)
  )
  const initial = loads
  assert.equal(calls.length, 0)
  await clock.tick()
  assert.deepEqual(calls, [["a", "b", "c"], ["other"], ["solo"]])
  assert.deepEqual(otherCalls, [["a"]])
  await clock.tick()
  assert.equal(calls.length, 3)
  await act(async () => {
    delay = false
    gate.resolve()
  })
  clock.visibility("hidden")
  await clock.tick()
  assert.equal(calls.length, 3)
  clock.visibility("visible")
  clock.visibility("visible")
  fail = true
  await clock.tick()
  assert.equal(calls.length, 6)
  fail = false
  await clock.tick()
  assert.equal(calls.length, 9)
  assert.equal(loads, initial)
  view.unmount()
  clock.visibility("visible")
  assert.equal(clock.queue.size, 0)
})

test("a delayed status cannot undo local Save, Send or Discard", async (t) => {
  const clock = statusClock(t)
  for (const action of ["Save", "Send", "Discard"]) {
    const draft = publicEmailDraft(stageEmailDraft(emailTool, emailInput)!)!
    const gate = Promise.withResolvers<void>()
    let reads = 0
    const api = {
      getApproval: async () => {
        reads++
        return {
          state: "pending",
          batchId: null,
          batchPending: 0,
          emailDraft: draft,
        }
      },
      approvalBatchStatus: async () => {
        await gate.promise
        return [
          { id: "appr_1", state: "executed", revision: 0, batchPending: 0 },
        ]
      },
      actOnEmailDraft: async () => ({
        ok: true,
        woke: true,
        approval: {
          state:
            action === "Send"
              ? "executed"
              : action === "Discard"
                ? "denied"
                : "pending",
          emailDraft: { ...draft, body: "Local change", revision: 1 },
        },
      }),
    } as unknown as Api
    const view = setup({}, [], { api })
    const body = await view.findByLabelText("Email body")
    await clock.tick()
    fireEvent.change(body, { target: { value: "Local change" } })
    fireEvent.click(view.getByRole("button", { name: action }))
    await waitFor(() =>
      action === "Save"
        ? view.getByText("Changes saved")
        : assert.ok(!view.queryByLabelText("Email body"))
    )
    await act(async () => gate.resolve())
    assert.equal(reads, 1)
    if (action === "Save") assert.ok(view.getByDisplayValue("Local change"))
    else assert.ok(view.getByText(action === "Send" ? "Sent" : "Discarded"))
    view.unmount()
  }
})

test("polling chunks a large group and loads detail only for changed or settled mail", async (t) => {
  const clock = statusClock(t)
  const base = publicEmailDraft(stageEmailDraft(emailTool, emailInput)!)!
  const ids = Array.from({ length: 11 }, (_, i) => "mail_" + i)
  let state = "pending"
  let revision = 0
  const lengths: number[] = []
  const detail: string[] = []
  const api = {
    getApproval: async (id: string) => {
      detail.push(id)
      return {
        state: id === ids[0] ? state : "pending",
        batchId: "many",
        batchPending: 11,
        emailDraft:
          id === ids[0]
            ? { ...base, revision, body: "Saved " + revision }
            : base,
      }
    },
    approvalBatchStatus: async (_: string, group: string[]) => {
      lengths.push(group.length)
      return group.map((id) => ({
        id,
        state: id === ids[0] ? state : "pending",
        batchPending: 11,
        revision: id === ids[0] ? revision : 0,
      }))
    },
  } as unknown as Api
  const view = render(
    <>
      {ids.map((id) => (
        <ApprovalCard key={id} approvalId={id} summary="Test" api={api} />
      ))}
    </>
  )
  await waitFor(() =>
    assert.equal(view.getAllByLabelText("Email body").length, 11)
  )
  detail.length = 0
  fireEvent.change(view.getAllByLabelText("Email body")[0], {
    target: { value: "Unsent change" },
  })
  revision = 1
  await clock.tick()
  assert.deepEqual(lengths, [10, 1])
  assert.deepEqual(detail, [ids[0]])
  assert.ok(view.getByDisplayValue("Unsent change"))
  assert.ok(view.getByText(/changed elsewhere/))
  await clock.tick()
  assert.equal(detail.length, 1)
  state = "executed"
  await clock.tick()
  assert.deepEqual(detail, [ids[0], ids[0]])
  assert.ok(view.getByText("Sent"))
  assert.ok(view.getByText("Saved 1"))
  assert.ok(view.getByText("Unsent change").closest("details"))
  view.unmount()
  assert.equal(clock.queue.size, 0)
})

test("a sibling decision invalidates an outstanding read and triggers one refresh", async (t) => {
  const clock = statusClock(t)
  const draft = publicEmailDraft(stageEmailDraft(emailTool, emailInput)!)!
  const gate = Promise.withResolvers<void>()
  let reads = 0,
    details = 0
  const api = {
    getApproval: async (id: string) => {
      details++
      return {
        state: "pending",
        batchId: "two",
        batchPending: 2,
        emailDraft: id === "mail" ? draft : undefined,
      }
    },
    decideApproval: async () => ({ ok: true, state: "denied", woke: true }),
    approvalBatchStatus: async (_: string, ids: string[]) => {
      const first = ++reads === 1
      if (first) await gate.promise
      return ids.map((id) => ({
        id,
        state: first ? "executed" : "pending",
        batchPending: 1,
        revision: 0,
      }))
    },
  } as unknown as Api
  const view = render(
    <>
      <ApprovalCard approvalId="mail" summary="Mail" api={api} />
      <ApprovalCard approvalId="other" summary="Other" api={api} />
    </>
  )
  await view.findByLabelText("Email body")
  await clock.tick()
  fireEvent.click(view.getByRole("button", { name: "Decline" }))
  await view.findByText("Declined")
  await act(async () => gate.resolve())
  assert.equal(clock.queue.size, 1)
  await clock.tick()
  assert.equal(reads, 2)
  assert.equal(details, 2)
  assert.ok(view.getByLabelText("Email body"))
  assert.equal(view.queryAllByText("Approve all 2").length, 0)
})
