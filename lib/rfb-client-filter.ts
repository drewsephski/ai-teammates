// Client-to-server RFB filter. Framebuffer requests and the handshake pass.
// Key, pointer and client cut text can be dropped without shifting the bytes
// that follow, so the stream stays in sync. Server-to-client bytes are not
// parsed here: the framebuffer and server cut text are forwarded as they are.

import { CLIPBOARD_TEXT_MAX_BYTES } from "@/lib/computer-control-policy"

type Phase =
  "version" | "security" | "vncAuth" | "clientInit" | "messages" | "drop"

// `skip` is the rest of a message whose length we know and must not forward.
// `drop` is a byte we cannot frame: everything after it is discarded, because
// forwarding it would let a key or a paste through.
type Step = {
  consumed: number
  forward?: Uint8Array
  phase: Phase
  skip?: number
}

const textEncoder = new TextEncoder()

function copy(buf: Uint8Array, start: number, end: number) {
  return buf.slice(start, end)
}

function u16(buf: Uint8Array, offset: number) {
  return (buf[offset]! << 8) | buf[offset + 1]!
}

function i32(buf: Uint8Array, offset: number) {
  return (
    (buf[offset]! << 24) |
    (buf[offset + 1]! << 16) |
    (buf[offset + 2]! << 8) |
    buf[offset + 3]!
  )
}

// Key, pointer and paste. Everything else the client sends is the picture.
function isInput(type: number) {
  return type === 4 || type === 5 || type === 6 || type === 255
}

function messageLength(
  buf: Uint8Array
): number | null | "drop" | { skip: number } {
  const type = buf[0]!
  if (type === 0) return buf.length >= 20 ? 20 : null
  if (type === 2) {
    if (buf.length < 4) return null
    const count = u16(buf, 2)
    const length = 4 + count * 4
    return buf.length >= length ? length : null
  }
  if (type === 3) return buf.length >= 10 ? 10 : null
  if (type === 4) return buf.length >= 8 ? 8 : null
  if (type === 5) return buf.length >= 6 ? 6 : null
  if (type === 6) {
    if (buf.length < 8) return null
    const declared = i32(buf, 4)
    const size = Math.abs(declared)
    const length = 8 + size
    // Larger than a paste we would accept. Skip those bytes; do not buffer
    // them and do not switch to forwarding the rest of the stream.
    if (size > CLIPBOARD_TEXT_MAX_BYTES) return { skip: length }
    return buf.length >= length ? length : null
  }
  if (type === 150) return buf.length >= 10 ? 10 : null
  if (type === 248) {
    if (buf.length < 9) return null
    const size = buf[8]!
    const length = 9 + size
    return buf.length >= length ? length : null
  }
  if (type === 250) return buf.length >= 4 ? 4 : null
  if (type === 251) {
    if (buf.length < 8) return null
    const screens = buf[6]!
    const length = 8 + screens * 16
    return buf.length >= length ? length : null
  }
  if (type === 255) {
    if (buf.length < 2) return null
    // QEMU extended key event. Any other subtype is not a length we know.
    if (buf[1] !== 0) return "drop"
    return buf.length >= 12 ? 12 : null
  }
  return "drop"
}

function next(
  buf: Uint8Array,
  phase: Phase,
  allowInput: boolean,
  clipboard: boolean
): Step | null {
  if (phase === "version") {
    if (buf.length < 12) return null
    const head = new TextDecoder("latin1").decode(buf.subarray(0, 12))
    if (!head.startsWith("RFB ")) return { consumed: buf.length, phase: "drop" }
    return { consumed: 12, forward: copy(buf, 0, 12), phase: "security" }
  }
  if (phase === "security") {
    if (buf.length < 1) return null
    const chosen = buf[0]!
    const forward = copy(buf, 0, 1)
    if (chosen === 1) return { consumed: 1, forward, phase: "clientInit" }
    if (chosen === 2) return { consumed: 1, forward, phase: "vncAuth" }
    return { consumed: buf.length, phase: "drop" }
  }
  if (phase === "vncAuth") {
    if (buf.length < 16) return null
    return { consumed: 16, forward: copy(buf, 0, 16), phase: "clientInit" }
  }
  if (phase === "clientInit") {
    if (buf.length < 1) return null
    return { consumed: 1, forward: copy(buf, 0, 1), phase: "messages" }
  }
  if (!buf.length) return null
  const length = messageLength(buf)
  if (length === null) return null
  if (length === "drop") return { consumed: buf.length, phase: "drop" }
  if (typeof length === "object") {
    const consumed = Math.min(buf.length, length.skip)
    return {
      consumed,
      phase: "messages",
      skip: length.skip - consumed,
    }
  }
  const type = buf[0]!
  let drop = !allowInput && isInput(type)
  if (type === 6 && (!clipboard || length - 8 > CLIPBOARD_TEXT_MAX_BYTES))
    drop = true
  return {
    consumed: length,
    forward: drop ? undefined : copy(buf, 0, length),
    phase: "messages",
  }
}

// `allowInput` is read when a whole client message is complete.
export function createRfbClientFilter(clipboard = true) {
  let phase: Phase = "version"
  let pending = new Uint8Array(0)
  let skip = 0
  return {
    push(chunk: Uint8Array, allowInput: boolean) {
      if (phase === "drop") return new Uint8Array(0)
      const joined = new Uint8Array(pending.length + chunk.length)
      joined.set(pending)
      joined.set(chunk, pending.length)
      pending = joined
      if (skip > 0 && pending.length) {
        const eat = Math.min(skip, pending.length)
        pending = pending.subarray(eat)
        skip -= eat
      }
      const parts: Uint8Array[] = []
      while (pending.length && skip === 0) {
        if (phase === "drop") break
        const step = next(pending, phase, allowInput, clipboard)
        if (!step) break
        if (step.forward?.length) parts.push(step.forward)
        pending = pending.subarray(step.consumed)
        phase = step.phase
        if (step.skip) skip += step.skip
      }
      if (phase === "drop") pending = new Uint8Array(0)
      const size = parts.reduce((sum, part) => sum + part.length, 0)
      const out = new Uint8Array(size)
      let offset = 0
      for (const part of parts) {
        out.set(part, offset)
        offset += part.length
      }
      return out
    },
  }
}

// Used by tests to build a cut-text message. Not a logger.
export function clientCutText(text: string) {
  const payload = textEncoder.encode(text)
  const message = new Uint8Array(8 + payload.length)
  message[0] = 6
  message[4] = (payload.length >>> 24) & 0xff
  message[5] = (payload.length >>> 16) & 0xff
  message[6] = (payload.length >>> 8) & 0xff
  message[7] = payload.length & 0xff
  message.set(payload, 8)
  return message
}
