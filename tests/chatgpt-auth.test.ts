import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import { test } from "node:test"
import { exportJWK, generateKeyPair, SignJWT } from "jose"
import { NextRequest } from "next/server"

import { startTestDatabase } from "./helpers/test-db"
import { CHATGPT_ISSUER, CHATGPT_RESOURCE } from "../lib/chatgpt-config"
import { hashChatGPTValue } from "../lib/chatgpt-crypto"
import { CHATGPT_PLAN_SCOPE } from "../lib/chatgpt-policy"

test("ChatGPT sign-up, provider choice, reconnect and sign-in use separate grants", async (t) => {
  const database = await startTestDatabase()
  const original = { ...process.env }
  t.after(async () => {
    process.env = original
    await database.stop()
  })
  const client = "oaiapp_fixture"
  const callback = "https://example.com/api/chatgpt/callback"
  Object.assign(process.env, {
    CHATGPT_CLIENT_ID: client,
    CHATGPT_REDIRECT_URI: callback,
    CHATGPT_PLAN_USAGE_ENABLED: "true",
    CHATGPT_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
    CLERK_SECRET_KEY: "sk_test_fixture",
  })
  const { publicKey, privateKey } = await generateKeyPair("RS256")
  const jwk = { ...(await exportJWK(publicKey)), kid: "fixture", alg: "RS256" }
  const userId = "new-user"
  let signupCount = 0
  let requestPlan = false
  let grant = true
  let subject = "one"
  let nonce = ""
  let challenge = ""
  let offline = false
  t.mock.method(
    globalThis,
    "fetch",
    async (url: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(url, init)
      const { origin, pathname } = new URL(request.url)
      if (origin === CHATGPT_ISSUER) {
        switch (pathname) {
          case "/.well-known/openid-configuration":
            return Response.json({
              issuer: origin,
              authorization_endpoint: origin + "/authorize",
              token_endpoint: origin + "/token",
              jwks_uri: origin + "/keys",
              revocation_endpoint: origin + "/revoke",
            })
          case "/keys":
            return Response.json({ keys: [jwk] })
          case "/revoke":
            return new Response(null, { status: 200 })
          case "/token": {
            const body = new URLSearchParams(await request.text())
            assert.equal(
              body.get("resource"),
              requestPlan ? CHATGPT_RESOURCE : null
            )
            assert.equal(
              hashChatGPTValue(body.get("code_verifier")!),
              challenge
            )
            const id_token = await new SignJWT({
              nonce,
              email: "signup@example.invalid",
              email_verified: true,
            })
              .setProtectedHeader({ alg: "RS256", kid: "fixture" })
              .setIssuer(origin)
              .setAudience(client)
              .setSubject(subject)
              .setIssuedAt()
              .setExpirationTime("5m")
              .sign(privateKey)
            return Response.json({
              id_token,
              access_token: "access",
              refresh_token: "refresh",
              expires_in: 3600,
              scope:
                requestPlan && grant
                  ? "openid resource.invoke " + CHATGPT_PLAN_SCOPE
                  : "openid",
            })
          }
        }
      }
      if (origin === "https://api.clerk.com") {
        if (pathname === "/v1/sign_in_tokens") {
          const body = await request.json()
          assert.equal(body.user_id, userId)
          assert.equal(body.expires_in_seconds, 60)
          return Response.json({
            object: "sign_in_token",
            token: "one-time",
            user_id: userId,
          })
        }
        if (pathname === "/v1/users" && request.method === "POST") {
          signupCount++
          assert.deepEqual((await request.json()).email_address, [
            "signup@example.invalid",
          ])
          return Response.json({ object: "user", id: userId })
        }
        if (pathname === "/v1/users") return Response.json([])
        if (pathname === "/v1/users/count")
          return Response.json({ object: "total_count", total_count: 0 })
      }
      if (request.url === CHATGPT_RESOURCE + "/models") {
        if (offline) throw new Error("private provider diagnostic")
        assert.equal(request.headers.get("authorization"), "Bearer access")
        return Response.json({
          models: [
            { slug: "eligible", display_name: "Eligible", visibility: "list" },
            { slug: "hidden", display_name: "Hidden", visibility: "hide" },
          ],
        })
      }
      throw new Error("Unexpected provider request")
    }
  )

  // Clerk captures fetch at module initialization. Install the fixtures first.
  const { startChatGPTAuth, completeChatGPTAuth } =
    await import("../lib/chatgpt-auth")
  const {
    getChatGPTStatus,
    saveChatGPTPreference,
    disconnectChatGPT,
    listChatGPTModels,
  } = await import("../services/chatgpt")
  const { isChatGPTSelected, getChatGPTAccessToken } =
    await import("../lib/chatgpt-connection")
  async function begin(intent: "sign-in" | "sign-up" | "connect") {
    const owner = intent === "connect" ? userId : null
    const { url, browserBinding } = await startChatGPTAuth(intent, owner)
    requestPlan =
      intent !== "sign-in" && process.env.CHATGPT_PLAN_USAGE_ENABLED === "true"
    assert.equal(url.searchParams.has("resource"), requestPlan)
    assert.equal(
      url.searchParams.get("scope")?.includes(CHATGPT_PLAN_SCOPE),
      requestPlan
    )
    challenge = url.searchParams.get("code_challenge")!
    nonce = url.searchParams.get("nonce")!
    const returned = new URL(callback)
    returned.searchParams.set("state", url.searchParams.get("state")!)
    returned.searchParams.set("code", "fixture")
    return (binding = browserBinding, session = owner) =>
      completeChatGPTAuth(returned, binding, session)
  }

  const signup = await begin("sign-up")
  await assert.rejects(signup("different-browser"), { code: "expired" })
  assert.deepEqual(await signup(), { ticket: "one-time" })
  await assert.rejects(signup(), { code: "expired" })
  assert.equal(signupCount, 1)
  assert.equal(
    (
      await saveChatGPTPreference("other", {
        userId,
        enabled: false,
        model: null,
      })
    ).ok,
    false
  )
  await disconnectChatGPT("other")
  assert.equal((await listChatGPTModels("other")).ok, false)
  assert.equal(await isChatGPTSelected(userId), true)
  assert.deepEqual(await listChatGPTModels(userId), {
    ok: true,
    models: [{ id: "eligible", name: "Eligible" }],
  })
  assert.equal(
    (await saveChatGPTPreference(userId, { enabled: true, model: "hidden" }))
      .ok,
    false
  )
  assert.deepEqual(
    await saveChatGPTPreference(userId, { enabled: true, model: "eligible" }),
    { ok: true, enabled: true, model: "eligible" }
  )

  await (
    await begin("sign-in")
  )()
  assert.equal(await getChatGPTAccessToken(userId), "access")
  assert.equal((await getChatGPTStatus(userId)).model, "eligible")
  offline = true
  assert.equal(
    (await saveChatGPTPreference(userId, { enabled: false, model: null })).ok,
    true
  )
  assert.equal(
    (await saveChatGPTPreference(userId, { enabled: true, model: null })).ok,
    false
  )
  assert.equal(await isChatGPTSelected(userId), false)
  offline = false
  await (
    await begin("connect")
  )()
  grant = false
  await (
    await begin("connect")
  )()
  const blocked = await getChatGPTStatus(userId)
  assert.ok(blocked.enabled && blocked.needsReconnect && !blocked.authorized)
  await assert.rejects(getChatGPTAccessToken(userId), /Reconnect/)
  grant = true
  await (
    await begin("connect")
  )()
  process.env.CHATGPT_PLAN_USAGE_ENABLED = "false"
  assert.equal((await getChatGPTStatus(userId)).needsReconnect, true)
  assert.equal(
    (await saveChatGPTPreference(userId, { enabled: false, model: null })).ok,
    true
  )
  assert.deepEqual(await disconnectChatGPT(userId), { revoked: true })
  process.env.CHATGPT_PLAN_USAGE_ENABLED = "true"
  await (
    await begin("sign-in")
  )()
  const disconnected = await getChatGPTStatus(userId)
  assert.ok(
    disconnected.connected &&
      !disconnected.enabled &&
      !disconnected.hasCredentials
  )
  assert.equal(signupCount, 1)
  subject = "another"
  await assert.rejects((await begin("connect"))(), { code: "already_linked" })
  await assert.rejects((await begin("connect"))(undefined, "wrong-account"), {
    code: "expired",
  })

  const { POST } = await import("../app/api/chatgpt/start/route")
  const crossSite = new NextRequest("http://internal/api/chatgpt/start", {
    method: "POST",
    headers: {
      host: "example.com",
      "x-forwarded-proto": "https",
      origin: "https://other.example",
    },
  })
  assert.equal((await POST(crossSite)).status, 400)
  const { GET } = await import("../app/api/chatgpt/status/route")
  assert.deepEqual(await GET().json(), { available: true })
  delete process.env.CHATGPT_CLIENT_ID
  assert.deepEqual(await GET().json(), { available: false })
})
