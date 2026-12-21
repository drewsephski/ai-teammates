import "./helpers/dom"
import "./helpers/css.mjs"
import type { GiftPreview } from "@/services/gifts"
import assert from "node:assert/strict"
import { afterEach, test } from "node:test"
import { act, cleanup, fireEvent, render } from "@testing-library/react"
import {
  AppRouterContext,
  type AppRouterInstance,
} from "next/dist/shared/lib/app-router-context.shared-runtime"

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

afterEach(() => {
  cleanup()
  window.history.replaceState(null, "", "/")
})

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
    assert.ok(view.getByRole("button", { name: "Plan a trip", pressed: true }))
    assert.ok(view.getByText(/open my computer, search a travel site/))
    assert.equal(view.queryByRole("button", { name: /claim/i }), null)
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
    fireEvent.click(view.getByRole("button", { name: "Sort email" }))
    fireEvent.click(view.getByRole("button", { name: "Draft a reply for two" }))
    const draft = await view.findByRole("form", { name: "Email draft" })
    assert.match(
      draft.querySelector("textarea")?.value ?? "",
      /Can we bring dessert/
    )
    assert.ok(view.getByText(/Send doesn’t email anyone/))
    fireEvent.click(view.getByRole("button", { name: "Send" }))
    await view.findByText(/didn’t email anyone/, undefined, { timeout: 3000 })
    assert.ok(view.getByText("Sent"))
    fireEvent.click(replay)
    await view.findByRole(
      "heading",
      { name: "A gift for you" },
      { timeout: 5000 }
    )
  }
})

test("demo tasks show different sample replies and copy only the selected prompt", async () => {
  const written: string[] = []
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: async (text: string) => void written.push(text) },
  })
  try {
    const view = render(<GiftDemoPage />)
    const click = (name: string) =>
      fireEvent.click(view.getByRole("button", { name }))
    click("Unwrap your gift")
    click("Open your computer")
    assert.ok(view.getByText(/cheapest nonstop is \$148/))
    assert.ok(view.getByText("Book the 7:05 am nonstop for $148"))
    click("Approve")
    assert.ok(view.getByText(/didn’t book anything/))
    click("Copy prompt")
    await view.findByRole("button", { name: "Copied" })
    assert.deepEqual(written, [
      "Find the cheapest round trip from Chicago to Denver, Friday to Sunday, the second weekend in March. Open your computer.",
    ])

    click("Find a deal")
    assert.ok(view.getByRole("button", { name: "Find a deal", pressed: true }))
    assert.ok(view.getByText("Scout"))
    assert.ok(view.getByText(/three stores/))
    assert.match(
      view.getByRole("link", { name: /bestbuy\.com/ }).getAttribute("href")!,
      /^https:\/\/www\.bestbuy\.com\//
    )
    assert.equal(view.queryByText(/cheapest nonstop/), null)
    assert.ok(view.getByRole("button", { name: "Copy prompt" }))
    click("Track the price daily")
    assert.ok(view.getByText(/check prices every morning/))
    click("Original prompt")
    assert.ok(view.getByText(/three stores/))
    click("Sort email")
    assert.ok(view.getByText("Kit"))
    assert.ok(view.getByText(/Maya needs a headcount/))
    click("Copy prompt")
    await view.findByRole("button", { name: "Copied" })
    assert.equal(
      written[1],
      view.getByText(/Look through my unread Gmail/).textContent
    )
  } finally {
    Reflect.deleteProperty(navigator, "clipboard")
  }
})

test("the demo keeps the prompt available when clipboard access is blocked", async () => {
  const view = render(<GiftDemoPage />)
  fireEvent.click(view.getByRole("button", { name: "Unwrap your gift" }))
  fireEvent.click(view.getByRole("button", { name: "Copy prompt" }))
  assert.match(
    (await view.findByRole("alert")).textContent ?? "",
    /copy it manually/
  )
  assert.ok(view.getByText(/cheapest round trip/))
  fireEvent.click(view.getByRole("button", { name: "Open your computer" }))
  assert.equal(view.queryByRole("alert"), null)
})

const { GiftContent } = await import("../components/gift/gift-content")
const { GiftOpen } = await import("../components/gift/gift-open")
const props = {
  token: "gift_abcdefghijklmnop",
  preview: {
    state: "available" as const,
    recipientName: "Riley",
    senderName: "Sam",
    message: "Enjoy your new team!",
    months: 6,
    computerHours: 50,
    bots: [{ name: "Ari", job: "Researcher", avatar: "blob:cloud:4" }],
    emailHint: "r••••@example.com",
    endsAt: null,
    ended: false,
  },
  account: null,
  device: "ios" as const,
}
function assertDownloads(view: ReturnType<typeof render>) {
  const iphone = view.getByRole("link", { name: /iPhone.*App Store/ })
  assert.equal(iphone.getAttribute("href"), iosAppStoreUrl)
  assert.equal(iphone.getAttribute("target"), "_blank")
  assert.equal(iphone.getAttribute("rel"), "noreferrer")
  const android = view.getByRole("link", { name: /Android/ })
  assert.equal(android.getAttribute("href"), androidDownloadPath)
  assert.equal(android.getAttribute("rel"), "noreferrer")
}

function assertNoDownloads(view: ReturnType<typeof render>) {
  assert.equal(
    view.queryAllByRole("link", { name: /iPhone|Android/ }).length,
    0
  )
}

test("a gift scan removes the fragment before refreshing and handles a blocked cookie", async (t) => {
  const path = `/gift/${props.token}`
  const signature = "a".repeat(22)
  window.history.replaceState(null, "", `${path}#${signature}`)
  const requests = t.mock.method(
    globalThis,
    "fetch",
    async () => new Response(null, { status: 204 })
  )
  const refreshed: string[] = []
  const router = {
    refresh: () => refreshed.push(window.location.href),
  } as unknown as AppRouterInstance
  // A blocked cookie leaves GiftOpen mounted after the refresh.
  const view = render(
    <AppRouterContext.Provider value={router}>
      <GiftOpen id={props.token} />
    </AppRouterContext.Provider>
  )
  await view.findByText(/Couldn't open this gift/)
  assert.deepEqual(refreshed, [new URL(path, window.location.origin).href])
  assert.equal(requests.mock.callCount(), 1)
  const [url, init] = requests.mock.calls[0].arguments
  assert.equal(url, `${path}/open`)
  assert.equal(init?.method, "POST")
  assert.equal(init?.body, signature)
})

test("unwrapping a real gift offers sign-in before downloads and returns to the opened gift", () => {
  const path = `/gift/${props.token}`
  window.history.replaceState(null, "", path)
  const historyLength = window.history.length
  const view = render(<GiftContent {...props} opened={false} />)
  assert.equal(window.location.search, "")
  assert.ok(view.getByRole("heading", { name: "A gift for Riley" }))
  assert.equal(view.queryByRole("link"), null)
  fireEvent.click(view.getByRole("button", { name: "Unwrap your gift" }))
  assert.equal(window.history.length, historyLength)
  assert.equal(window.location.pathname, path)
  assert.equal(window.location.search, "?opened=1")
  assert.ok(view.getByText(props.preview.message))
  // The sample task leads the letter, before any accordion is opened.
  const samples = view.getByRole("region", { name: "Try Ari before you claim" })
  assert.equal(samples.closest('[data-slot="accordion-item"]'), null)
  assert.ok(view.getByText(/Find the original study/))
  const pro = view.getByRole("button", {
    name: /6 months of Krafty Pro/,
    expanded: false,
  })
  assert.ok(view.getByText(/Starts when you claim/))
  fireEvent.click(pro)
  assert.equal(pro.getAttribute("aria-expanded"), "true")
  assert.ok(view.getByText(/AI allowance and 50 hours of cloud computer time/))
  const bots = view.getByRole("button", { name: /Meet Ari/, expanded: false })
  fireEvent.click(bots)
  assert.equal(bots.getAttribute("aria-expanded"), "true")
  assert.equal(pro.getAttribute("aria-expanded"), "true")
  assert.ok(view.getByText("Researcher"))
  assert.ok(view.getByText(/r••••@example.com/))
  assert.equal(view.queryByRole("button", { name: /^claim/i }), null)
  assertNoDownloads(view)
  assert.ok(view.getByText(/save your bots to your account/))
  assert.ok(view.getByText(/App Store or for Android/))
  const back = encodeURIComponent(`/gift/${props.token}?opened=1`)
  assert.equal(
    view.getByRole("link", { name: /Create an account/ }).getAttribute("href"),
    `/sign-up?redirect_url=${back}`
  )
  assert.equal(
    view
      .getByRole("link", { name: /already have an account/ })
      .getAttribute("href"),
    `/sign-in?redirect_url=${back}`
  )
  view.unmount()
})

test("a signed-in recipient must explicitly claim, even after returning from sign-in", async () => {
  for (const opened of [true, false]) {
    let claims = 0
    const account = {
      email: "riley@example.com",
      switchAccount: <button type="button">Use a different account</button>,
      claim: async (choice?: unknown) => {
        assert.equal(choice, undefined)
        claims++
        return claims === 1
          ? { ok: false as const, error: "Try again" }
          : {
              ok: true as const,
              endsAt: new Date("2027-06-01"),
              chatId: "first",
            }
      },
    }
    const view = render(
      <GiftContent {...props} opened={opened} account={account} />
    )
    if (!opened)
      fireEvent.click(view.getByRole("button", { name: "Unwrap your gift" }))
    assert.equal(view.queryByRole("button", { name: "Unwrap your gift" }), null)
    assert.equal(claims, 0)
    assertNoDownloads(view)
    assert.ok(view.getByText("Claiming as riley@example.com."))
    const claimButton = view.getByRole("button", { name: "Claim your gift" })
    fireEvent.click(claimButton)
    assertNoDownloads(view)
    assert.equal((await view.findByRole("alert")).textContent, "Try again")
    assert.equal(claims, 1)
    assertNoDownloads(view)
    fireEvent.click(claimButton)
    await view.findByText("It’s yours, Riley.")
    assert.equal(claims, 2)
    assertDownloads(view)
    assert.equal(
      view.getAllByRole("link")[0].getAttribute("href"),
      iosAppStoreUrl
    )
    assert.ok(view.getByText(/I already have an account/))
    assert.ok(view.getByText(account.email))
    assert.equal(
      view
        .getByRole("link", { name: /Continue on the web/ })
        .getAttribute("href"),
      "/chats/first"
    )
    view.unmount()
  }
})

test("a signed-out return to a claimed card offers downloads without exposing the team", () => {
  const view = render(
    <GiftContent {...props} opened preview={{ state: "claimed" }} />
  )
  assertDownloads(view)
  assert.ok(view.getByRole("link", { name: "Sign in to Krafty" }))
  assert.equal(view.queryByText("Ari"), null)
})

test("a claimed gift skips unwrapping and restores the saved chat alongside both downloads", () => {
  const claimed = render(
    <GiftContent
      {...props}
      opened={false}
      preview={{
        ...props.preview,
        state: "yours",
        chatId: "saved",
        endsAt: new Date("2027-06-01"),
      }}
      account={{
        email: "riley@example.com",
        switchAccount: null,
        claim: async () => assert.fail("must not claim again"),
      }}
    />
  )
  assert.ok(claimed.getByText("It’s yours, Riley."))
  assert.equal(claimed.queryByRole("button"), null)
  assert.equal(
    claimed
      .getByRole("link", { name: /Continue on the web/ })
      .getAttribute("href"),
    "/chats/saved"
  )
  assertDownloads(claimed)
  assert.ok(claimed.getByText(/Ari is ready/))
})

test("confirmation leads with the phone download, keeps the desktop QR and falls back to workspace", () => {
  for (const device of ["ios", "android", null] as const) {
    const view = render(
      <GiftContent
        {...props}
        opened
        device={device}
        preview={{
          ...props.preview,
          state: "yours",
          chatId: null,
          endsAt: new Date("2027-06-01"),
        }}
        account={{
          email: null,
          switchAccount: null,
          claim: async () => assert.fail("must not claim again"),
        }}
      />
    )
    assertDownloads(view)
    const targets = view
      .getAllByRole("link")
      .map((link) => link.getAttribute("href"))
    assert.deepEqual(
      targets.slice(0, 3),
      device === "android"
        ? [androidDownloadPath, iosAppStoreUrl, "/workspace"]
        : [iosAppStoreUrl, androidDownloadPath, "/workspace"]
    )
    assert.equal(
      !!view.queryByText("Scan with your iPhone camera"),
      device === null
    )
    assert.equal(!!view.queryByText(/same Apple Account/), device !== "android")
    assert.ok(view.getByText(/I already have an account/))
    view.unmount()
  }
})

function openSeries(lastDate: string, mixed = false) {
  const calls: unknown[] = []
  const schedule = { kind: "daily" as const, days: [0], time: "17:00" }
  const bots = [
    {
      ...props.preview.bots[0],
      routine: { title: "Sunday series", schedule, lastDate, weeks: 3 },
    },
    ...(mixed
      ? [
          {
            ...props.preview.bots[0],
            name: "Lou",
            routine: { title: "Weekly recap", schedule },
          },
        ]
      : []),
  ]
  const view = render(
    <GiftContent
      {...props}
      opened
      preview={{ ...props.preview, bots }}
      account={{
        email: null,
        switchAccount: null,
        claim: async (choice) => {
          calls.push(choice)
          return { ok: true, endsAt: new Date("2027-06-01"), chatId: "first" }
        },
      }}
    />
  )
  return { view, calls }
}

test("ended series leave only a plain gift claim with scheduling off", async () => {
  const { view, calls } = openSeries("2000-01-02")
  assert.equal(view.queryAllByRole("button", { name: /routines/i }).length, 0)
  assert.equal(
    view.queryAllByRole("region", { name: "Scheduled routines" }).length,
    0
  )
  assert.equal(view.queryAllByText(/use your AI allowance/).length, 0)
  assert.ok(view.getByText(/This series has ended/))
  assert.deepEqual(calls, [])
  fireEvent.click(view.getByRole("button", { name: "Claim your gift" }))
  await view.findByText("It’s yours, Riley.")
  assert.deepEqual(calls, [
    {
      enabled: false,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    },
  ])
})

test("an open gift refreshes at the last slot and when returning to the tab", async (t) => {
  const cutoff = new Date(2027, 2, 21, 17).getTime()
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: cutoff - 1000 })
  for (const tabReturn of [false, true]) {
    t.mock.timers.setTime(cutoff - 1000)
    const { view, calls } = openSeries("2027-03-21")
    assert.ok(view.getByRole("button", { name: "Claim & start routines" }))
    act(() => {
      if (tabReturn) {
        t.mock.timers.setTime(cutoff + 1)
        document.dispatchEvent(new Event("visibilitychange"))
      } else {
        t.mock.timers.tick(1000)
      }
    })
    assert.deepEqual(calls, [])
    await act(async () => {
      fireEvent.click(view.getByRole("button", { name: "Claim your gift" }))
    })
    assert.deepEqual(calls, [
      {
        enabled: false,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      },
    ])
    view.unmount()
  }
})

test("only future routines are offered for a mixed gift", async () => {
  for (const enabled of [true, false]) {
    const { view, calls } = openSeries("2000-01-02", true)
    assert.equal(view.queryAllByText(/Sunday series/).length, 0)
    assert.ok(view.getByText(/Weekly recap/))
    fireEvent.click(
      view.getByRole("button", {
        name: enabled ? "Claim & start routines" : "Claim with routines paused",
      })
    )
    await view.findByText("It’s yours, Riley.")
    assert.deepEqual(calls, [
      { enabled, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone },
    ])
    view.unmount()
  }
})

test("a gift shows the schedule before either explicit start or paused claim", async () => {
  for (const enabled of [true, false]) {
    const calls: unknown[] = []
    const view = render(
      <GiftContent
        {...props}
        opened
        preview={{
          ...props.preview,
          bots: [
            {
              ...props.preview.bots[0],
              routine: {
                title: "Fishing forecast",
                schedule: { kind: "daily", days: [5], time: "17:30" },
              },
            },
          ],
        }}
        account={{
          email: null,
          switchAccount: null,
          claim: async (choice) => {
            calls.push(choice)
            return { ok: true, endsAt: new Date("2027-06-01"), chatId: "first" }
          },
        }}
      />
    )
    assert.ok(view.getByText("Fishing forecast · Fri at 5:30pm"))
    assertNoDownloads(view)
    assert.equal(
      view.getByText(/Fishing forecast/).closest('[data-slot="accordion"]'),
      null
    )
    assert.ok(view.getByText(/your time zone and use your AI allowance/))
    fireEvent.click(view.getByText("Meet Ari"))
    fireEvent.click(view.getByRole("button", { name: "Make a packing list" }))
    assert.ok(view.getByText(/Pack your license/))
    assert.deepEqual(calls, [])
    fireEvent.click(
      view.getByRole("button", {
        name: enabled ? "Claim & start routines" : "Claim with routines paused",
      })
    )
    await view.findByText("It’s yours, Riley.")
    assertDownloads(view)
    assert.deepEqual(calls, [
      { enabled, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone },
    ])
    view.unmount()
  }
})

test("gift samples switch between the recipient’s bots and copy only the active example", async () => {
  const bots = [
    { name: "Penny", job: "Draft campus content", avatar: "blob:cloud:4" },
    {
      name: "Max",
      job: "Research college audiences and growth experiments",
      avatar: "blob:blob:5",
    },
    {
      name: "Lou",
      job: "Find campus partners and draft outreach",
      avatar: "blob:pebble:3",
    },
  ]
  const written: string[] = []
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: async (text: string) => void written.push(text) },
  })
  try {
    const view = render(
      <GiftContent
        {...props}
        opened
        preview={{ ...props.preview, bots }}
        account={{
          email: null,
          switchAccount: null,
          claim: async () => assert.fail("samples cannot claim"),
        }}
      />
    )
    fireEvent.click(view.getByText("Meet your 3 bots"))
    const click = (name: RegExp) =>
      fireEvent.click(view.getByRole("button", { name }))
    assert.ok(
      view.getByRole("button", {
        name: /Draft a post with Penny/,
        pressed: true,
      })
    )
    assert.ok(view.getByText(/Still looking for your people/))
    click(/Make it a poll/)
    assert.ok(view.getByText(/What’s your first stop/))
    click(/Test an idea with Max/)
    assert.ok(view.getByText(/Split students randomly/))
    click(/Pick a metric/)
    click(/Copy prompt/)
    await view.findByRole("button", { name: "Copied" })
    assert.deepEqual(written, [
      "Design a one-week test to get more students to join our campus community. Pick a metric.",
    ])
    click(/Find partners with Lou/)
    assert.ok(view.getByRole("button", { name: "Copy prompt" }))
    click(/Draft an intro/)
    assert.ok(view.getByText(/join your next hall meeting/))
    click(/Original prompt/)
    assert.ok(view.getByText(/orientation leaders/))
    assert.ok(view.getByRole("button", { name: "Claim your gift" }))
  } finally {
    Reflect.deleteProperty(navigator, "clipboard")
  }
})

test("an occupational therapy gift opens on a playable quiz without claiming or contacting a bot", () => {
  const bots = [
    {
      name: "Flo",
      avatar: "blob:tablet:1",
      job: "daily occupational therapy tips and quizzes",
    },
    {
      name: "Tags",
      avatar: "blob:teardrop:9",
      job: "thrift finds and sale days",
    },
    { name: "Mochi", avatar: "blob:teardrop:4", job: "cats and comedy" },
    {
      name: "Pip",
      avatar: "blob:cloud:3",
      job: "family debate host",
      routine: {
        title: "Sunday debate",
        weeks: 26,
        schedule: { kind: "daily" as const, days: [0], time: "17:00" },
      },
    },
  ]
  const view = render(
    <GiftContent
      {...props}
      opened
      preview={{ ...props.preview, bots }}
      account={{
        email: null,
        switchAccount: null,
        claim: async () => assert.fail("quiz cannot claim"),
      }}
    />
  )
  fireEvent.click(view.getByText("Meet your 4 bots"))
  assert.equal(view.queryByRole("combobox"), null)
  const flo = view.getByRole("button", {
    name: "OT quiz with Flo",
    pressed: true,
  })
  const tags = view.getByRole("button", { name: "Thrift hunt with Tags" })
  const mochi = view.getByRole("button", { name: "Cat headlines with Mochi" })
  const pip = view.getByRole("button", { name: "Family debate with Pip" })
  const question = view.getByRole("group", {
    name: /What would you ask first/,
  })
  const options = question.querySelectorAll("button")
  assert.equal(options.length, 3)
  assert.equal(question.querySelector('[role="status"]'), null)
  fireEvent.click(options[0])
  assert.ok(view.getByText(/Tools might matter later/))
  fireEvent.click(options[1])
  assert.ok(view.getByText(/Exactly\. Sam might miss/))
  assert.equal(options[0].getAttribute("aria-pressed"), "false")
  assert.equal(options[1].getAttribute("aria-pressed"), "true")
  const team = view.getByRole("button", { name: /Meet your 4 bots/ })
  fireEvent.click(team)
  assert.equal(team.getAttribute("aria-expanded"), "false")
  fireEvent.click(team)
  assert.equal(
    view.getByRole("button", {
      name: "What part do you miss most?",
      pressed: true,
    }),
    options[1]
  )
  assert.ok(view.getByText(/Exactly\. Sam might miss/))
  fireEvent.click(options[2])
  assert.ok(view.getByText(/A simpler recipe assumes/))
  fireEvent.click(tags)
  assert.equal(view.queryByText(/I miss baking/), null)
  fireEvent.click(mochi)
  assert.ok(view.getByText(/Satire/))
  fireEvent.click(pip)
  assert.ok(view.getByText(/Give me a conversation starter/))
  fireEvent.click(flo)
  assert.equal(view.getByRole("button", { pressed: true }), flo)
  assert.ok(view.getByRole("button", { name: "Claim & start routines" }))
  assert.ok(view.getByRole("button", { name: "Claim with routines paused" }))
})

test("switching tasks keeps one selection and one live reply, even on rapid changes", async () => {
  const { GiftExamples } = await import("../components/gift/gift-examples")
  const { trip, deal } = await import("../lib/gift-role-examples")
  const examples = [
    { ...trip, name: "Pip", avatar: "blob:cloud:4" },
    { ...deal, name: "Scout", avatar: "blob:blob:5" },
  ]
  const view = render(<GiftExamples examples={examples} />)
  const group = view.getByRole("group", { name: "Choose a task" })
  const live = view.container.querySelector('[aria-atomic="true"]')
  const first = view.getByRole("button", { name: trip.label })
  const second = view.getByRole("button", { name: deal.label })
  fireEvent.click(view.getByRole("button", { name: trip.followUp }))
  fireEvent.click(first)
  assert.ok(view.getByText(trip.revised))
  for (const button of [second, first, second]) fireEvent.click(button)
  assert.equal(view.getByRole("button", { pressed: true }), second)
  assert.equal(view.getByRole("group", { name: "Choose a task" }), group)
  assert.equal(view.container.querySelector('[aria-atomic="true"]'), live)
  assert.ok(live?.contains(view.getByText(deal.reply)))
  assert.equal(view.queryByText(trip.revised), null)
  view.rerender(<GiftExamples examples={examples.slice(0, 1)} />)
  assert.equal(view.queryByRole("group"), null)
  assert.ok(view.getByText(trip.reply))
})

test("large gifts keep every sample accessible even with duplicate bot names", () => {
  const bots = Array.from({ length: 50 }, (_, index) => ({
    ...props.preview.bots[0],
    job: `Collect pottery pattern ${index + 1}`,
  }))
  const view = render(
    <GiftContent {...props} opened preview={{ ...props.preview, bots }} />
  )
  fireEvent.click(view.getByText("Meet your 50 bots"))
  const choose = view.getByRole("combobox", { name: "Choose a task" })
  assert.equal(view.getAllByRole("option").length, 50)
  fireEvent.change(choose, { target: { value: "49" } })
  assert.ok(
    view.getByText(/Ari, help me get started with “Collect pottery pattern 50”/)
  )
})

test("gifts without bots and protected gift states show no samples", () => {
  for (const preview of [
    { ...props.preview, bots: [] },
    { state: "invalid" },
    { state: "claimed" },
    { state: "expired" },
    { state: "revoked" },
  ] satisfies GiftPreview[]) {
    const view = render(<GiftContent {...props} opened preview={preview} />)
    assert.equal(
      view.queryByRole("region", { name: "Try a sample task" }),
      null
    )
    view.unmount()
  }
})
