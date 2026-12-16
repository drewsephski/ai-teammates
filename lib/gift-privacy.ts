// Includes Clerk return URLs, encoded redirects, card cookies and old path links.
export function isGiftUrl(value: string) {
  return /(?:\/|%(?:25)*2f)(?:admin(?:\/|%(?:25)*2f))?gifts?(?:\/|%(?:25)*2f|[?#\s]|$)|gift_[\w-]{16}[.#]|krafty-gift=/i.test(
    value
  )
}

export function filterGiftLog<
  T extends { message: string; attributes?: Record<string, unknown> },
>(log: T) {
  if (
    isGiftUrl(log.message) ||
    Object.values(log.attributes ?? {}).some(
      (value) => typeof value === "string" && isGiftUrl(value)
    )
  )
    return null
  return log
}

export function redactGiftSpan<
  T extends { name: string; attributes: Record<string, unknown> },
>(span: T): T {
  if (
    isGiftUrl(span.name) ||
    Object.values(span.attributes).some(
      (value) => typeof value === "string" && isGiftUrl(value)
    )
  ) {
    return { ...span, name: "Private gift", attributes: {} }
  }
  return span
}
