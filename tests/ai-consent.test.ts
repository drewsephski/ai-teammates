import assert from "node:assert/strict"
import { test, type TestContext } from "node:test"
import { ZodError } from "zod"

import {
  aiConsentSchema,
  allowsAnthropic,
  ANTHROPIC_CONSENT_VERSION,
  consentVersionOf,
} from "../lib/ai-consent"
import { anthropicAllowed } from "../lib/ai-consent-store"
import { AI_CONSENT_SAVE_ERROR, recordAIConsent } from "../services/ai-consent"

test("only consent v3 or later, the first to name Anthropic, allows it", () => {
  assert.equal(ANTHROPIC_CONSENT_VERSION, 3)
  for (const version of [null, undefined, 0, 1, 2])
    assert.equal(allowsAnthropic(version), false)
  for (const version of [3, 4, 10]) assert.equal(allowsAnthropic(version), true)
})

test("the stored version is read from Clerk private metadata only when valid", () => {
  assert.equal(consentVersionOf({ aiConsentVersion: 3 }), 3)
  for (const metadata of [
    undefined,
    null,
    "3",
    {},
    { aiConsentVersion: "3" },
    { aiConsentVersion: 2.5 },
    { aiConsentVersion: 0 },
    { aiConsentVersion: -3 },
    { aiConsentVersion: null },
  ])
    assert.equal(consentVersionOf(metadata), null)
})

test("the app reports a whole version, or null to withdraw", () => {
  assert.deepEqual(aiConsentSchema.parse({ version: 3 }), { version: 3 })
  assert.deepEqual(aiConsentSchema.parse({ version: null }), { version: null })
  for (const body of [
    {},
    { version: "3" },
    { version: 0 },
    { version: 3.5 },
    { version: 10_000 },
    null,
  ])
    assert.equal(aiConsentSchema.safeParse(body).success, false)
})

function setAnthropicKey(t: TestContext, enabled = true) {
  const saved = process.env.ANTHROPIC_API_KEY
  t.after(() => {
    if (saved === undefined) delete process.env.ANTHROPIC_API_KEY
    else process.env.ANTHROPIC_API_KEY = saved
  })
  if (enabled) process.env.ANTHROPIC_API_KEY = "test"
  else delete process.env.ANTHROPIC_API_KEY
}

test("each new operation sees withdrawals and regrants across readers", async (t) => {
  setAnthropicKey(t)
  const metadata = new Map<string, unknown>([
    ["user_a", { aiConsentVersion: 3 }],
    ["user_b", { aiConsentVersion: 2 }],
  ])
  const read = async (id: string) => ({ privateMetadata: metadata.get(id) })
  const worker = t.mock.fn(read)
  const web = t.mock.fn(read)
  assert.equal(await anthropicAllowed("user_a", worker), true)
  metadata.delete("user_a")
  assert.equal(await anthropicAllowed("user_a", web), false)
  assert.equal(await anthropicAllowed("user_a", worker), false)
  metadata.set("user_a", { aiConsentVersion: 3 })
  assert.equal(await anthropicAllowed("user_a", worker), true)
  assert.equal(worker.mock.callCount(), 3)
  assert.equal(await anthropicAllowed("user_b", web), false)
  metadata.set("user_b", { aiConsentVersion: 1 })
  assert.equal(await anthropicAllowed("user_b", web), false)
  metadata.set("user_b", { aiConsentVersion: "3" })
  assert.equal(await anthropicAllowed("user_b", web), false)
})

test("an earlier grant returned late cannot undo a withdrawal", async (t) => {
  setAnthropicKey(t)
  const old = Promise.withResolvers<{
    privateMetadata: Record<string, number>
  }>()
  const read = t.mock.fn(async () => ({ privateMetadata: {} }))
  read.mock.mockImplementationOnce(() => old.promise)
  const first = anthropicAllowed("user_a", read)
  assert.equal(await anthropicAllowed("user_a", read), false)
  old.resolve({ privateMetadata: { aiConsentVersion: 3 } })
  assert.equal(await first, true)
  assert.equal(await anthropicAllowed("user_a", read), false)
  assert.equal(read.mock.callCount(), 3)
})

test("without an Anthropic key no account is routed to it, and Clerk isn't asked", async (t) => {
  setAnthropicKey(t, false)
  const read = t.mock.fn(async () => ({
    privateMetadata: { aiConsentVersion: 3 },
  }))
  assert.equal(await anthropicAllowed("user_a", read), false)
  assert.equal(read.mock.callCount(), 0)
})

test("an unreadable permission uses the gateway and retries on the next operation", async (t) => {
  setAnthropicKey(t)
  const read = t.mock.fn(async () => ({
    privateMetadata: { aiConsentVersion: 3 },
  }))
  read.mock.mockImplementationOnce(async () => {
    throw new TypeError("fetch failed")
  })
  assert.equal(await anthropicAllowed("user_a", read), false)
  assert.equal(await anthropicAllowed("user_a", read), true)
  assert.equal(read.mock.callCount(), 2)
})

test("recording a permission saves the parsed version for that account", async () => {
  const saves: [string, number | null][] = []
  const save = async (userId: string, version: number | null) => {
    saves.push([userId, version])
  }
  assert.deepEqual(await recordAIConsent("user_a", { version: 3 }, save), {
    version: 3,
  })
  assert.deepEqual(await recordAIConsent("user_a", { version: null }, save), {
    version: null,
  })
  assert.deepEqual(saves, [
    ["user_a", 3],
    ["user_a", null],
  ])
  await assert.rejects(
    recordAIConsent("user_a", { version: "3" }, save),
    ZodError
  )
  assert.equal(saves.length, 2)
})

test("a failed save is reported as a retryable upstream error", async () => {
  await assert.rejects(
    recordAIConsent("user_a", { version: 3 }, async () => {
      throw new Error("Clerk is down")
    }),
    { message: AI_CONSENT_SAVE_ERROR }
  )
})
