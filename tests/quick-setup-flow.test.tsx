import "./helpers/avatar-motion"
import "./helpers/css.mjs"
import assert from "node:assert/strict"
import { afterEach, mock, test } from "node:test"
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react"
import {
  AppRouterContext,
  type AppRouterInstance,
} from "next/dist/shared/lib/app-router-context.shared-runtime"
import {
  Dialog,
  DialogContent,
  DialogDescription,
} from "../components/ui/dialog"
import { SetupFlow } from "../components/quick-setup/flow"
import type { QuickSetupInput } from "../lib/quick-setup-input"
import type { SetupContext } from "../lib/quick-setup"

Object.assign(globalThis, {
  self: window,
  getComputedStyle: window.getComputedStyle,
  NodeFilter: window.NodeFilter,
  HTMLButtonElement: window.HTMLButtonElement,
  ResizeObserver: class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
})
afterEach(() => {
  cleanup()
  mock.restoreAll()
})

const apps = ["Gmail", "Outlook", "Slack", "Notion", "Airtable"].map(
  (name) => ({
    name,
    slug: name.toLowerCase(),
    noAuth: false,
    category: "Work",
  })
)
function setup(options: Partial<SetupContext> = {}, authorize = false) {
  const calls: QuickSetupInput[] = []
  const pushes: string[] = []
  const skipped: string[] = []
  const connected: string[] = []
  let step = "job"
  const router = {
    push: (href: string) => pushes.push(href),
  } as unknown as AppRouterInstance
  render(
    <AppRouterContext.Provider value={router}>
      <Dialog open>
        <DialogContent showCloseButton={false} scrollable={false}>
          <DialogDescription>Set up a bot</DialogDescription>
          <SetupFlow
            context={{
              tier: "free",
              routineAvailable: true,
              occupied: [],
              active: [],
              unavailable: false,
              ...options,
            }}
            load={async (query) => ({
              apps:
                "slugs" in query
                  ? apps.slice(0, 4)
                  : apps.filter((a) =>
                      a.name.toLowerCase().includes(query.search.toLowerCase())
                    ),
            })}
            run={async (input) => {
              calls.push(input)
              return { ok: true, chatId: "new", warnings: [] }
            }}
            connect={async (slug) => {
              connected.push(slug)
              if (authorize)
                return {
                  ok: true,
                  accountId: "account",
                  state: "current",
                  url: "https://example.org/connect",
                }
              throw new Error("Connection failed")
            }}
            onStep={(next) => {
              step = next
            }}
            skip={() => skipped.push(step)}
          />
        </DialogContent>
      </Dialog>
    </AppRouterContext.Provider>
  )
  return { calls, pushes, skipped, connected }
}
function click(name: string | RegExp) {
  fireEvent.click(screen.getByRole("button", { name }))
}
function choose(name: string) {
  fireEvent.click(screen.getByRole("radio", { name }))
}
function toApps() {
  click("Continue")
  choose("Developer")
  click("Continue")
}
function review() {
  click("Continue")
  choose("Every Friday")
  click("Continue")
  click("Review bot")
}
test("review, edit, and start one task in the new bot's chat", async () => {
  const { calls, pushes } = setup()
  toApps()
  await screen.findByText("Outlook")
  click("Outlook")
  review()
  assert.match(
    (screen.getByLabelText("Instructions") as HTMLTextAreaElement).value,
    /Outlook/
  )
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Nora" } })
  assert.equal(calls.length, 0)
  click("Run it now")
  await waitFor(() => assert.equal(calls.length, 1))
  assert.equal(calls[0].bot.name, "Nora")
  assert.equal(calls[0].answers.role, "developer")
  assert.equal(calls[0].answers.frequency, "friday")
  assert.deepEqual(pushes, ["/chats/new"])
})
for (const [i, step] of [
  "job",
  "role",
  "apps",
  "frequency",
  "style",
  "review",
].entries()) {
  test(`skipping ${step} makes no bot, routine or connection`, async () => {
    const { calls, connected, skipped } = setup()
    for (let n = 0; n < i; n++) click(n === 4 ? "Review bot" : "Continue")
    if (step === "apps") await screen.findByText("Gmail")
    click(/^Skip,/)
    assert.deepEqual(skipped, [step])
    assert.deepEqual(calls, [])
    assert.deepEqual(connected, [])
  })
}
test("selected catalog apps and browser-only sites survive navigation and the routine can be disabled", async () => {
  const { calls } = setup()
  toApps()
  click("Browse all apps")
  const search = screen.getByRole("searchbox")
  fireEvent.change(search, { target: { value: "air" } })
  await screen.findByText("Airtable")
  click("Airtable")
  click("Use another site")
  fireEvent.change(screen.getByLabelText("Site name or URL"), {
    target: { value: "Portal" },
  })
  click("Add site")
  await screen.findByRole("button", { name: "Remove Portal" })
  assert.equal(
    screen
      .getByRole("button", { name: "Airtable" })
      .getAttribute("aria-pressed"),
    "true"
  )
  review()
  click("Edit apps")
  click("Save apps")
  fireEvent.click(screen.getByRole("switch"))
  click("Run it now")
  await waitFor(() => assert.equal(calls.length, 1))
  assert.equal(calls[0].answers.frequency, "ask")
  assert.deepEqual(calls[0].answers.sites, ["Portal"])
  assert.match(calls[0].bot.instructions, /Airtable.*Portal/)
})
test("Free counts existing and pending toolkits once, blocks a fourth and still finishes", async () => {
  const { calls } = setup({ active: ["gmail"], occupied: ["gmail", "github"] })
  toApps()
  await screen.findByText("Gmail")
  click("Gmail")
  click("Slack")
  click("Notion")
  assert.ok(screen.getByText(/App limit reached/))
  assert.equal(
    screen.getByRole("link", { name: "upgrade to Pro" }).getAttribute("href"),
    "/pricing"
  )
  review()
  click("Run it now")
  await waitFor(() => assert.equal(calls.length, 1))
  assert.deepEqual(
    calls[0].answers.apps.map((app) => app.slug),
    ["gmail", "slack"]
  )
})
test("failed OAuth still creates the bot, sign-in waits for confirmation", async () => {
  mock.method(window, "open", () => null)
  const { calls, connected } = setup()
  toApps()
  await screen.findByText("Gmail")
  click("Gmail")
  review()
  click("Connect Gmail")
  assert.deepEqual(connected, [])
  click("Run it now")
  await waitFor(() => assert.equal(calls.length, 1))
  assert.deepEqual(connected, ["gmail"])
  assert.equal(calls[0].answers.apps[0].slug, "gmail")
})

test("a one-off custom job skips scheduling and survives back navigation", async () => {
  const { calls } = setup()
  choose("Something else")
  const job = "Compare GitHub issues just once"
  fireEvent.change(screen.getByLabelText("What should your bot do?"), {
    target: { value: job },
  })
  toApps()
  await screen.findByText("Slack")
  click("Continue")
  click("Back")
  await screen.findByText("Slack")
  click("Continue")
  choose("Detailed")
  click("Review bot")
  assert.equal(screen.queryByRole("switch"), null)
  click("Run it now")
  await waitFor(() => assert.equal(calls.length, 1))
  assert.equal(calls[0].bot.job, job)
  assert.equal(calls[0].answers.frequency, "ask")
  assert.equal(calls[0].answers.style, "detailed")
})

test("reopened answers prefill review and Start over clears the draft without creating anything", async () => {
  const { calls } = setup({
    answers: {
      job: "research",
      custom: "",
      role: "creator",
      apps: [apps[1]],
      sites: ["Portal"],
      frequency: "morning",
      style: "detailed",
    },
  })
  assert.equal(
    (screen.getByRole("radio", { name: "Research" }) as HTMLInputElement)
      .checked,
    true
  )
  click("Continue")
  click("Continue")
  await screen.findByText("Slack")
  click("Continue")
  click("Continue")
  click("Review bot")
  assert.match(
    (screen.getByLabelText("Instructions") as HTMLTextAreaElement).value,
    /Outlook.*Portal/
  )
  click("Start over")
  toApps()
  await screen.findByText("Outlook")
  assert.equal(
    screen
      .getByRole("button", { name: "Outlook" })
      .getAttribute("aria-pressed"),
    "false"
  )
  assert.equal(screen.queryByText("Portal"), null)
  assert.equal(calls.length, 0)
})

test("only the matching verified OAuth callback continues the first run", async () => {
  const original = globalThis.BroadcastChannel
  const receivers = new Set<Channel>()
  class Channel {
    onmessage?: (event: { data: unknown }) => void
    constructor() {
      receivers.add(this)
    }
    close() {
      receivers.delete(this)
    }
  }
  function complete(state: string) {
    for (const channel of [...receivers])
      channel.onmessage?.({
        data: { questionId: `setup:${state}`, connected: true },
      })
  }
  Object.defineProperty(globalThis, "BroadcastChannel", {
    value: Channel,
    configurable: true,
  })
  mock.method(window, "open", () => null)
  try {
    const { calls } = setup({}, true)
    toApps()
    await screen.findByText("Gmail")
    click("Gmail")
    review()
    click("Connect Gmail")
    click("Run it now")
    await screen.findByText("Open sign-in")
    await act(async () => complete("unrelated"))
    assert.equal(calls.length, 0)
    await act(async () => complete("current"))
    assert.equal(calls.length, 1)
  } finally {
    Object.defineProperty(globalThis, "BroadcastChannel", {
      value: original,
      configurable: true,
    })
  }
})
