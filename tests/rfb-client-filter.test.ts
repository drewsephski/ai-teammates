import assert from "node:assert/strict"
import test from "node:test"

import { CLIPBOARD_TEXT_MAX_BYTES } from "../lib/computer-control-policy"
import { clientCutText, createRfbClientFilter } from "../lib/rfb-client-filter"

function bytes(...parts: number[][]) {
  const chunks = parts.map((part) => Uint8Array.from(part))
  const size = chunks.reduce((sum, chunk) => sum + chunk.length, 0)
  const out = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.length
  }
  return out
}

function concat(...parts: Uint8Array[]) {
  return bytes(...parts.map((part) => [...part]))
}

const version = [..."RFB 003.008\n"].map((char) => char.charCodeAt(0))
const handshake = bytes(version, [1], [1])
const framebuffer = [3, 0, 0, 0, 0, 0, 4, 0, 3, 0]
const key = [4, 1, 0, 0, 0, 0, 0, 97]
const pointer = [5, 1, 0, 10, 0, 20]
const cut = clientCutText("secret-password")

function feed(
  filter: ReturnType<typeof createRfbClientFilter>,
  chunk: Uint8Array,
  allow: boolean
) {
  const parts: Uint8Array[] = []
  // Split every third byte so a short read cannot desync the next message.
  for (let index = 0; index < chunk.length; index += 3)
    parts.push(filter.push(chunk.subarray(index, index + 3), allow))
  return concat(...parts.filter((part) => part.length > 0))
}

test("input is dropped while a bot holds the lease, and the picture still passes", () => {
  const filter = createRfbClientFilter()
  const sent = concat(
    handshake,
    Uint8Array.from(framebuffer),
    Uint8Array.from(key),
    Uint8Array.from(pointer),
    cut,
    Uint8Array.from(framebuffer)
  )
  const forwarded = feed(filter, sent, false)
  assert.deepEqual(
    forwarded,
    concat(
      handshake,
      Uint8Array.from(framebuffer),
      Uint8Array.from(framebuffer)
    )
  )
  assert.equal(forwarded.includes(97), false)
})

test("the same frames pass when the person holds the lease", () => {
  const filter = createRfbClientFilter()
  const sent = concat(
    handshake,
    Uint8Array.from(framebuffer),
    Uint8Array.from(key),
    Uint8Array.from(pointer),
    cut
  )
  assert.deepEqual(feed(filter, sent, true), sent)
})

test("a cut text over the cap is dropped without eating the next frame", () => {
  const filter = createRfbClientFilter()
  const huge = clientCutText("x".repeat(CLIPBOARD_TEXT_MAX_BYTES + 8))
  const sent = concat(handshake, huge, Uint8Array.from(framebuffer))
  assert.deepEqual(
    feed(filter, sent, true),
    concat(handshake, Uint8Array.from(framebuffer))
  )
})

test("an unknown client byte is dropped, and so is every byte after it", () => {
  const filter = createRfbClientFilter()
  const after = Uint8Array.from([9, 9, 9, ...key])
  const sent = concat(handshake, Uint8Array.from([7]), after)
  assert.deepEqual(feed(filter, sent, false), handshake)
  // A later allow does not reopen a stream we can no longer frame.
  assert.equal(filter.push(Uint8Array.from(key), true).length, 0)
})

test("a cut text whose length we will not buffer is skipped, not forwarded", () => {
  const filter = createRfbClientFilter()
  const declared = CLIPBOARD_TEXT_MAX_BYTES + 4
  const header = new Uint8Array(8)
  header[0] = 6
  header[4] = (declared >>> 24) & 0xff
  header[5] = (declared >>> 16) & 0xff
  header[6] = (declared >>> 8) & 0xff
  header[7] = declared & 0xff
  const sent = concat(
    handshake,
    header,
    new Uint8Array(declared),
    Uint8Array.from(framebuffer),
    Uint8Array.from(key)
  )
  assert.deepEqual(
    feed(filter, sent, true),
    concat(handshake, Uint8Array.from(framebuffer), Uint8Array.from(key))
  )
})

test("an unknown QEMU subtype does not let a key through", () => {
  const filter = createRfbClientFilter()
  const sent = concat(
    handshake,
    Uint8Array.from([255, 1]),
    Uint8Array.from(key)
  )
  assert.deepEqual(feed(filter, sent, true), handshake)
})

test("server bytes are not this filter's job", () => {
  // The bridge forwards server frames untouched. This only checks the helper
  // does not invent a server parser that would hide cut text from the client.
  assert.equal(clientCutText("hi")[0], 6)
})

test("private sessions drop fragmented clipboard messages even while typing", () => {
  assert.deepEqual(
    feed(
      createRfbClientFilter(false),
      concat(handshake, cut, bytes(key, pointer)),
      true
    ),
    concat(handshake, bytes(key, pointer))
  )
})
