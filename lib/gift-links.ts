import { createHmac, randomBytes, timingSafeEqual } from "node:crypto"

import { siteUrl } from "@/lib/marketing/site"

// A gift's link is `/gift/<id>#<signature>`: the id names the row, and an
// HMAC of it under GIFT_LINK_SECRET proves the link was issued here. Nothing
// secret is stored, so a database leak can't claim gifts, and an admin can
// download a card's QR code again at any time. Short enough for an NFC
// NTAG213 tag (144 bytes) and a low-density QR code.

const ID_BYTES = 12 // 96 bits, base64url: 16 characters
const SIGNATURE_BYTES = 16 // 128 bits, base64url: 22 characters
const TOKEN_PATTERN = /^(gift_[A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{22})$/

export const giftPath = "/gift"
export const giftCookie = "krafty-gift"

// Accept previously issued full tokens as well as scoped card cookies.
export function giftRequestToken(path: string, cookie?: string) {
  if (typeof path !== "string") return ""
  if (TOKEN_PATTERN.test(path)) return path
  return /^gift_[\w-]{16}$/.test(path) && cookie?.startsWith(path + ".")
    ? cookie
    : ""
}

export function giftLinkSecret(value = process.env.GIFT_LINK_SECRET) {
  if (!value || value.length < 32)
    throw new Error("Gift links aren't configured. Set GIFT_LINK_SECRET.")
  return value
}

export function newGiftId() {
  return `gift_${randomBytes(ID_BYTES).toString("base64url")}`
}

function signature(id: string, secret: string) {
  return createHmac("sha256", secret)
    .update(`krafty-gift:${id}`)
    .digest()
    .subarray(0, SIGNATURE_BYTES)
}

export function giftToken(id: string, secret: string) {
  return `${id}.${signature(id, secret).toString("base64url")}`
}

/** The gift id a token names, or null when it wasn't issued with `secret`. */
export function verifyGiftToken(token: string, secret: string) {
  if (typeof token !== "string") return null
  const match = TOKEN_PATTERN.exec(token)
  if (!match) return null
  const [, id, given] = match
  const expected = signature(id, secret)
  const actual = Buffer.from(given, "base64url")
  if (
    actual.length !== expected.length ||
    actual.toString("base64url") !== given
  )
    return null
  return timingSafeEqual(actual, expected) ? id : null
}

/** The production link, so a card printed from any checkout works. */
export function giftUrl(token: string) {
  return new URL(`${giftPath}/${token.replace(".", "#")}`, siteUrl).href
}
