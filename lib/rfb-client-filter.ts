// Client-to-server RFB filter. Framebuffer requests and the handshake pass.
// Key, pointer and client cut text can be dropped without shifting the bytes
// that follow, so the stream stays in sync. Server-to-client bytes are not
// parsed here: the framebuffer and server cut text are forwarded as they are.

import { CLIPBOARD_TEXT_MAX_BYTES } from "@/lib/computer-control-policy"

type Phase =
  "version" | "security" | "vncAuth" | "clientInit" | "messages" | "passthrough"

type Step = { consumed: number; forward?: Uint8Array; phase: Phase }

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

function messageLength(buf: Uint8Array): number | null | "passthrough" {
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
    // A length this large is not a clipboard. Stop parsing rather than wait.
    if (size > 1024 * 1024) return "passthrough"
    const length = 8 + size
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
    if (buf[1] !== 0) return "passthrough"
    return buf.length >= 12 ? 12 : null
  }
  return "passthrough"
}

function next(buf: Uint8Array, phase: Phase, allowInput: boolean): Step | null {
  if (phase === "version") {
    if (buf.length < 12) return null
    const head = new TextDecoder("latin1").decode(buf.subarray(0, 12))
    if (!head.startsWith("RFB "))
      return {
        consumed: buf.length,
        forward: copy(buf, 0, buf.length),
        phase: "passthrough",
      }
    return { consumed: 12, forward: copy(buf, 0, 12), phase: "security" }
  }
  if (phase === "security") {
    if (buf.length < 1) return null
    const chosen = buf[0]!
    const forward = copy(buf, 0, 1)
    if (chosen === 1) return { consumed: 1, forward, phase: "clientInit" }
    if (chosen === 2) return { consumed: 1, forward, phase: "vncAuth" }
    return {
      consumed: buf.length,
      forward: copy(buf, 0, buf.length),
      phase: "passthrough",
    }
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
  if (length === "passthrough")
    return {
      consumed: buf.length,
      forward: copy(buf, 0, buf.length),
      phase: "passthrough",
    }
  const type = buf[0]!
  let drop = !allowInput && isInput(type)
  if (type === 6 && length - 8 > CLIPBOARD_TEXT_MAX_BYTES) drop = true
  return {
    consumed: length,
    forward: drop ? undefined : copy(buf, 0, length),
    phase: "messages",
  }
}

// `allowInput` is read when a whole client message is complete.
export function createRfbClientFilter() {
  let phase: Phase = "version"
  let pending = new Uint8Array(0)
  return {
    push(chunk: Uint8Array, allowInput: boolean) {
      if (phase === "passthrough") return chunk
      const joined = new Uint8Array(pending.length + chunk.length)
      joined.set(pending)
      joined.set(chunk, pending.length)
      pending = joined
      const parts: Uint8Array[] = []
      while (true) {
        if (phase === "passthrough") break
        const step = next(pending, phase, allowInput)
        if (!step) break
        if (step.forward?.length) parts.push(step.forward)
        pending = pending.subarray(step.consumed)
        phase = step.phase
      }
      if (phase === "passthrough" && pending.length) {
        parts.push(pending)
        pending = new Uint8Array(0)
      }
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
