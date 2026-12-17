import assert from "node:assert/strict"
import { test } from "node:test"
import { startTestDatabase } from "./helpers/test-db"
import { parseScreenRead, buildScreenSnapshot } from "../lib/screen-reader"
import {
  PRIVATE_ENTRY_DISABLED,
  privateRequest,
  verifiedHost,
  publicPage,
} from "../lib/private-auth-policy"
import { busyResult, LEASE_TTL_MS } from "../lib/computer-lease-policy"
import { verifyDesktopTicket, TicketReplayGuard } from "../lib/desktop-ticket"

test("disconnect, cancellation, lease expiry, pause, stale viewer and cleanup failure leave bots fenced", async () => {
  const database = await startTestDatabase()
  try {
    const { db } = await import("../db")
    const { bots, chats, chatMembers } = await import("../db/schema")
    const computer = await import("../lib/account-computer")
    const { createSandboxTools } = await import("../lib/sandbox-tools")
    const { websiteAuth } = await import("../services/private-auth")
    const { privateComputer, assertOrdinaryComputer, changePrivateAuth } =
      await import("../lib/private-auth-store")
    const owner = "owner"
    for (const [botId, chatId] of [
      ["first", "one"],
      ["second", "two"],
    ]) {
      await db
        .insert(bots)
        .values({ id: botId, userId: owner, name: botId, job: "Test" })
      await db
        .insert(chats)
        .values({ id: chatId, userId: owner, kind: "direct" })
      await db.insert(chatMembers).values({ botId, chatId })
    }
    const provider = {
      create: async () => "sandbox",
      remove: async () => {},
      exists: async () => true,
      pause: async () => {},
    }
    const id = await computer.ensureAccountComputer(owner, provider)
    const turn = { runKey: "ai:fixture:1", botId: "first", chatId: "one" }
    const attempt = (runKey: string) =>
      computer.acquireComputerLease(
        owner,
        { ...turn, runKey },
        { waitMs: 0, now: () => Date.now() + 10 * LEASE_TTL_MS }
      )
    await computer.acquireComputerLease(owner, turn)
    let failed = true
    const run: NonNullable<Parameters<typeof websiteAuth>[3]> = async (
      _owner,
      _id,
      perform
    ) =>
      perform({
        check: async () => {},
        prepare: async () => {},
        site: async () => ({
          hostname: "identity.example.test",
          settings: false,
        }),
        settings: async () => {},
        cleanup: async () => {
          if (failed) throw Error("cleanup failed")
        },
      })
    const request = (data: unknown, chatId = "one", enableEntry = true) =>
      websiteAuth(owner, chatId, data, run, "fixture", enableEntry)
    const denied = { action: "start", questionId: "q" }
    let providerCalls = 0
    await assert.rejects(
      websiteAuth(
        owner,
        "one",
        denied,
        async () => {
          providerCalls++
          return {}
        },
        "fixture"
      ),
      { message: PRIVATE_ENTRY_DISABLED }
    )
    assert.equal(providerCalls, 0)
    assert.equal((await privateComputer(owner)).auth, null)
    const start = await request({ action: "start", questionId: "q" })
    const viewer = start.viewer!
    assert.equal(start.hostname, "identity.example.test")
    const guard = new TicketReplayGuard()
    const ticket = new URL(start.url!, "https://fixture.test").searchParams.get(
      "ticket"
    )!
    assert.deepEqual(verifyDesktopTicket(ticket, "one", "fixture", guard), {
      userId: owner,
      privateViewer: viewer,
    })
    assert.equal(verifyDesktopTicket(ticket, "one", "fixture", guard), null)
    assert.equal(await computer.computerLeaseHeld(owner, turn.runKey), false)
    await computer.releaseComputerLease(owner, turn.runKey)
    await computer.releaseHumanComputerLease(owner, ["idle", "interrupted"])
    await computer.pauseAccountComputer(owner, provider)
    assert.equal(await computer.claimHumanResume(owner), null)
    await assert.rejects(computer.takeHumanComputerLease(owner, "two"))
    await assert.rejects(assertOrdinaryComputer(id))
    await assert.rejects(
      request({ action: "start", questionId: "other" }, "two")
    )
    const second = {
      ...turn,
      botId: "second",
      chatId: "two",
      runKey: "ai:parallel:1",
    }
    const competing = await Promise.all(
      [turn, second].map((holder) =>
        computer.acquireComputerLease(owner, holder, { waitMs: 0 })
      )
    )
    assert.ok(competing.every((result) => !result.ok))
    const deny = async () => {
      const lease = await attempt("ai:other:2")
      assert.equal(lease.ok, false)
      return busyResult("you")
    }
    const unexpected = async (): Promise<never> => {
      throw Error("unexpected provider access")
    }
    const tools = createSandboxTools(deny, {
      gesture: unexpected,
      shell: unexpected,
      complete: unexpected,
    })
    const call = { toolCallId: "fixture", messages: [], context: {} }
    const results = await Promise.all([
      ...[tools.viewScreen, tools.showScreen, tools.readScreen].map((tool) =>
        tool.execute!({}, call)
      ),
      tools.openOnScreen.execute!({ url: "https://site.test" }, call),
      tools.mouseClick.execute!(
        { x: 1, y: 1, button: "left", double: false },
        call
      ),
      tools.keyboardType.execute!({ text: "synthetic input" }, call),
      tools.bash.execute!({ command: "pwd", timeout: 1 }, call),
      tools.listFiles.execute!({ path: "." }, call),
    ])
    for (const result of results) assert.deepEqual(result, busyResult("you"))
    await assert.rejects(
      request({ action: "finish", viewer, outcome: "continue" })
    )
    const rotated = await request({ action: "reconnect", viewer }, "one", false)
    assert.notEqual(rotated.viewer, viewer)
    await assert.rejects(
      request({ action: "finish", viewer, outcome: "cancel" })
    )
    const old = (await privateComputer(owner)).auth!
    await changePrivateAuth(owner, id, old, { ...old, claimed: true })
    await assert.rejects(changePrivateAuth(owner, id, old, null))
    const finish = {
      action: "finish",
      viewer: rotated.viewer,
      outcome: "continue",
    }
    await assert.rejects(request(finish), /cleanup failed/)
    await assert.rejects(assertOrdinaryComputer(id))
    failed = false
    assert.deepEqual(await request(finish, "one", false), { finished: true })
    await assert.rejects(request(finish, "one", false))
    await assert.rejects(request(denied, "one", false), {
      message: PRIVATE_ENTRY_DISABLED,
    })
    await assertOrdinaryComputer(id)
    assert.equal((await attempt("ai:other:3")).ok, true)
    const again = await request({ action: "start", questionId: "new" })
    await assert.rejects(request(finish))
    const recovered = await request(
      { action: "reconnect", viewer: again.viewer },
      "two"
    )
    await assert.rejects(
      request(
        { action: "finish", viewer: recovered.viewer, outcome: "continue" },
        "two"
      )
    )
    await request(
      { action: "finish", viewer: recovered.viewer, outcome: "cancel" },
      "two"
    )
    assert.equal(await computer.accountComputerId(owner), id)
  } finally {
    await database.stop()
  }
})

test("typed verification fields and callback parameters are absent from model text", () => {
  const url = "https://example.test/callback?code=FIXTURE-CALLBACK#SENSITIVE"
  const input = parseScreenRead(
    JSON.stringify({
      app: "Firefox",
      window: "Check " + url,
      url,
      elements: [
        { r: "label", n: "Your verification code is 456789" },
        { r: "entry", n: "Verification code", v: "SYNTHETIC-MFA-FIELD", i: 1 },
      ],
    })
  )
  assert.ok(!("error" in input))
  const output = buildScreenSnapshot(input, { width: 1024, height: 768 })
  assert.doesNotMatch(output.text, /SYNTHETIC|FIXTURE|SENSITIVE|456789/)
  assert.equal(publicPage(url), "https://example.test/callback")
  assert.equal(verifiedHost("identity.example.test\n"), "identity.example.test")
  for (const invalid of [
    "example.test/path",
    "a@site.test",
    "site.test?code=123",
    "http://site.test",
    "localhost",
  ])
    assert.equal(verifiedHost(invalid), null)
  assert.equal(
    privateRequest.safeParse({ action: "start", password: "fixture" }).success,
    false
  )
})
