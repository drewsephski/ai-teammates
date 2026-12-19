import { auth } from "@clerk/nextjs/server"
import { NextRequest, NextResponse } from "next/server"

import { publicOrigin } from "@/lib/api-response"
import { chatGPTConfig } from "@/lib/chatgpt-config"
import { chatGPTCookieName, startChatGPTAuth } from "@/lib/chatgpt-auth"

async function start(request: NextRequest, connect: boolean) {
  const config = chatGPTConfig()
  const origin = publicOrigin(request.headers)
  const signup = request.nextUrl.searchParams.get("intent") === "sign-up"
  const back = signup ? "/sign-up" : "/sign-in"
  const failure = (code: "unavailable" | "failed") =>
    connect
      ? NextResponse.json({ error: code }, { status: 503 })
      : NextResponse.redirect(new URL(`${back}?chatgpt=${code}`, origin), 303)
  if (!config) return failure("unavailable")
  if (
    origin !== config.origin ||
    (connect && request.headers.get("origin") !== config.origin)
  )
    return NextResponse.json(
      { error: "Use the configured application URL to connect ChatGPT." },
      { status: 400 }
    )
  const { userId } = await auth()
  // Never turn a sign-in link into permission to change a signed-in account.
  if (connect && !userId)
    return NextResponse.json({ error: "link_required" }, { status: 401 })
  if (!connect && userId)
    return NextResponse.redirect(new URL("/usage#chatgpt-plan", origin), 303)
  try {
    const intent = connect ? "connect" : signup ? "sign-up" : "sign-in"
    const attempt = await startChatGPTAuth(intent, userId)
    // A form redirect to OpenAI can violate the site's form-action CSP.
    // A signed-in browser starts with a same-origin fetch, then navigates.
    const response = connect
      ? NextResponse.json({ url: attempt.url.href })
      : NextResponse.redirect(attempt.url, 303)
    response.cookies.set(chatGPTCookieName("oauth"), attempt.browserBinding, {
      httpOnly: true,
      secure: config.origin.startsWith("https:"),
      sameSite: "lax",
      path: "/",
      maxAge: 600,
    })
    response.headers.set("Cache-Control", "no-store")
    response.headers.set("Referrer-Policy", "no-referrer")
    return response
  } catch {
    return failure("failed")
  }
}

export function GET(request: NextRequest) {
  return start(request, false)
}

export function POST(request: NextRequest) {
  return start(request, true)
}
