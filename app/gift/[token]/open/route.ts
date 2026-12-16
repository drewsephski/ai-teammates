import { NextResponse } from "next/server"
import { giftCookie, giftLinkSecret, verifyGiftToken } from "@/lib/gift-links"

// Exchange the fragment for a short-lived capability scoped to this card.
// No user data or claim is involved. The custom header requires same origin.
export async function POST(
  request: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token: id } = await params
  if (
    request.headers.get("x-krafty-gift") !== "open" ||
    !/^gift_[\w-]{16}$/.test(id) ||
    !request.body
  )
    return new Response(null, { status: 400 })
  // Some proxies omit Content-Length. Bound the actual bytes instead.
  const reader = request.body.getReader()
  let signature = ""
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    if (signature.length + value.length > 22) {
      await reader.cancel()
      return new Response(null, { status: 400 })
    }
    signature += String.fromCharCode(...value)
  }
  const token = id + "." + signature
  if (verifyGiftToken(token, giftLinkSecret()) !== id)
    return new Response(null, { status: 404 })
  const response = new NextResponse(null, {
    status: 204,
    headers: { "Cache-Control": "private, no-store" },
  })
  response.cookies.set(giftCookie, token, {
    path: `/gift/${id}`,
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 3600,
  })
  return response
}
