import "./helpers/dom"
import assert from "node:assert/strict"
import { afterEach, test } from "node:test"
import { cleanup, fireEvent, render } from "@testing-library/react"

import { GiftAdminForm } from "../components/gift/gift-admin-form"
import type { GiftCreateInput } from "../db/schema"
import { giftDefaults } from "../lib/gift-policy"

afterEach(cleanup)

test("an admin can add a fourth starter bot", () => {
  const view = render(
    <GiftAdminForm
      roles={[]}
      createGift={async () => assert.fail("unexpected submit")}
      onCreated={() => assert.fail("unexpected gift")}
    />
  )
  const add = view.getByRole("button", { name: "Add a bot" })
  for (let i = 0; i < 4; i++) fireEvent.click(add)
  assert.ok(view.getByRole("group", { name: "Bot 4" }))
})

test("import lets the admin review and edit a gift without creating it until submit", async () => {
  const routine = {
    title: "Weekend",
    prompt: "Find a local event",
    schedule: { kind: "daily" as const, time: "16:00", days: [4] },
  }
  const draft: GiftCreateInput = {
    ...giftDefaults,
    months: 6,
    senderName: "Sender",
    recipientName: "Test",
    message: "Happy holidays",
    recipientEmail: "",
    bots: [
      {
        name: "Scout",
        job: "Events",
        roleId: "",
        note: "Find free things",
        routine,
      },
    ],
  }
  const calls: GiftCreateInput[] = []
  const view = render(
    <GiftAdminForm
      roles={[]}
      createGift={async (data) => {
        calls.push(data)
        throw new Error("offline")
      }}
      onCreated={() => assert.fail("offline")}
    />
  )
  const input = view.getByLabelText(/Import a draft/)
  function load(data: unknown) {
    const file = new File([], "gift.json")
    Object.defineProperty(file, "text", {
      value: async () => JSON.stringify(data),
    })
    fireEvent.change(input, { target: { files: [file] } })
  }
  load(draft)
  await view.findByDisplayValue("Weekend")
  assert.ok(view.getByDisplayValue("6"))
  assert.ok(view.getByDisplayValue("Test"))
  assert.ok(view.getByDisplayValue("16:00"))
  load({
    ...draft,
    bots: [{ ...draft.bots[0], routine: { ...routine, prompt: "" } }],
  })
  await view.findByRole("alert")
  assert.ok(view.getByDisplayValue("Weekend"))
  assert.deepEqual(calls, [])
  fireEvent.click(view.getByRole("button", { name: "Fri" }))
  fireEvent.click(view.getByRole("button", { name: "Thu" }))
  fireEvent.click(view.getByRole("button", { name: "Create gift" }))
  await view.findByText(/Couldn't confirm/)
  assert.deepEqual(calls, [
    {
      ...draft,
      bots: [
        {
          ...draft.bots[0],
          routine: { ...routine, schedule: { ...routine.schedule, days: [5] } },
        },
      ],
    },
  ])
  fireEvent.click(view.getByRole("button", { name: "Remove routine" }))
  assert.equal(view.queryByDisplayValue("Weekend"), null)
})

test("an imported series shows the questions and keeps them when the time changes", async () => {
  const schedule = {
    kind: "daily" as const,
    days: [0],
    time: "17:00",
    series: {
      start: "2026-12-25",
      weeklyFrom: "2027-01-03",
      questions: ["First?", "Second?"],
    },
  }
  const routine = {
    title: "Weekly question",
    prompt: "Offer a perspective",
    schedule,
  }
  const draft: GiftCreateInput = {
    ...giftDefaults,
    senderName: "Sender",
    recipientName: "Recipient",
    message: "Enjoy!",
    bots: [{ roleId: "", name: "Host", job: "Chat", note: "", routine }],
  }
  const calls: GiftCreateInput[] = []
  const view = render(
    <GiftAdminForm
      roles={[]}
      createGift={async (data) => {
        calls.push(data)
        throw new Error("offline")
      }}
      onCreated={() => assert.fail("offline")}
    />
  )
  const file = new File([], "series.json")
  Object.defineProperty(file, "text", {
    value: async () => JSON.stringify(draft),
  })
  fireEvent.change(view.getByLabelText(/Import a draft/), {
    target: { files: [file] },
  })
  await view.findByText("First?")
  assert.ok(view.getByText(/5pm on Dec 25, then weekly from Sun, Jan 3/))
  assert.ok(view.getByText("Second?"))
  fireEvent.change(view.getByDisplayValue("17:00"), {
    target: { value: "16:30" },
  })
  fireEvent.click(view.getByRole("button", { name: "Create gift" }))
  await view.findByText(/Couldn't confirm/)
  assert.deepEqual(calls[0].bots[0].routine?.schedule, {
    ...schedule,
    time: "16:30",
  })
})
