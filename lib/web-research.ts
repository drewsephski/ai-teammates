import type { ModelMessage } from "ai"

// Only infer a batch from a direct request in the current user message.
// A previous turn, a tool result or a request for links alone is insufficient.
export function requestedPageReads(messages: ModelMessage[], readTop?: number) {
  const last = messages.findLastIndex((message) => message.role === "user")
  const user = messages[last]
  if (user?.role !== "user") return readTop
  const text =
    typeof user.content === "string"
      ? user.content
      : user.content
          .flatMap((part) => (part.type === "text" ? [part.text] : []))
          .join("\n")
  if (
    /\b(?:do not|don['’]t|never|without|avoid|skip)\b[^.!?\n]{0,48}\b(?:open|read|visit|browse|fetch)\w*|\bsnippets? only\b/i.test(
      text
    )
  )
    return undefined
  if (
    messages
      .slice(last + 1)
      .some(
        (message) =>
          message.role === "tool" &&
          message.content.some(
            (part) =>
              part.type === "tool-result" && part.toolName === "searchWeb"
          )
      )
  )
    return readTop
  const match = text.match(
    /(?:^|[.!?;\n]\s*|\bthen\s+)(?:please\s+)?(?:open|read|visit)(?: and read)? (?:the )?(?:top|first) (?:(one|two|three|[123]) (?:distinct |unique )?(?:search )?(?:results?|pages?|sources?|links?)|(?:search )?(?:result|page|source|link))\b/i
  )
  if (!match) return readTop
  switch (match[1]?.toLowerCase()) {
    case "2":
    case "two":
      return 2
    case "3":
    case "three":
      return 3
    default:
      return 1
  }
}

// Comparison only. The original provider URL is used for every request.
// MDN identifies documentation pages by path. Other sites may use a query
// or hash router for content identity, e.g. two different watch?v= links.
export function webPageKey(raw: string) {
  const url = new URL(raw)
  if (!/^#(?:!|\/)/.test(url.hash)) url.hash = ""
  if (
    url.hostname === "developer.mozilla.org" &&
    /^\/(?:[^/]+\/)?docs\//.test(url.pathname)
  ) {
    url.search = ""
    url.pathname = url.pathname.replace(/\/$/, "")
  } else {
    for (const name of [...url.searchParams.keys()]) {
      if (/^(?:utm_.*|gclid|fbclid|msclkid)$/i.test(name))
        url.searchParams.delete(name)
    }
  }
  return url.href
}

export function distinctSources<T extends { url: string }>(results: T[]) {
  const seen = new Set<string>()
  return results.filter(({ url }) => {
    const key = webPageKey(url)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}
