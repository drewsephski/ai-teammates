import assert from "node:assert/strict"
import { test } from "node:test"
import { desktopCloseAction } from "../components/computer-status"
import { pauseAfterDesktopUpgrade } from "../components/desktop-pause"

test("Close skips a known inactive computer but pauses a running one even before Watch", () => {
  assert.equal(desktopCloseAction("idle", "none"), "close")
  assert.equal(desktopCloseAction("paused", "paused"), "close")
  assert.equal(desktopCloseAction("missing", "paused"), "close")
  assert.equal(desktopCloseAction("idle", "running"), "pause")
  assert.equal(desktopCloseAction("checking", "none"), "pause")
  assert.equal(desktopCloseAction("check-failed", "none"), "pause")
  assert.equal(desktopCloseAction("connected", "running"), "pause")
  // The status check can still say paused while Resume is connecting or
  // after its socket dropped without reporting the server's state.
  assert.equal(desktopCloseAction("connecting", "paused"), "pause")
  assert.equal(desktopCloseAction("disconnected", "paused"), "pause")
})

for (const event of ["open", "close"]) {
  test(`Close waits for an in-flight desktop upgrade to ${event} before pausing once`, async () => {
    const socket = Object.assign(new EventTarget(), {
      readyState: WebSocket.CONNECTING,
    })
    let pauses = 0
    const request = pauseAfterDesktopUpgrade(socket, async () => ++pauses)
    await Promise.resolve()
    assert.equal(pauses, 0)
    socket.dispatchEvent(new Event(event))
    assert.equal(await request, 1)
    socket.dispatchEvent(new Event("close"))
    assert.equal(pauses, 1)
  })
}

test("Close propagates a pause refusal or failure even without a viewer", async () => {
  const refusal = { ok: false, message: "Computer busy" }
  assert.equal(
    await pauseAfterDesktopUpgrade(null, async () => refusal),
    refusal
  )
  await assert.rejects(
    pauseAfterDesktopUpgrade(null, async () => {
      throw new Error("Offline")
    }),
    /Offline/
  )
})
