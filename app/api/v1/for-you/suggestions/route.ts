import { after } from "next/server"

import { apiRoute } from "@/lib/api"
import { refreshForYou } from "@/services/for-you"

// Opt-in clients follow a running scan via GET /for-you. Older builds expect
// the completed suggestions (including the single-card response) in this POST.
// ?force=false only scans when the stored suggestions are stale.
export const POST = apiRoute(async (caller, request) => {
  const state = await refreshForYou(caller, {
    force: request.nextUrl.searchParams.get("force") !== "false",
    waitUntil:
      request.nextUrl.searchParams.get("background") === "true"
        ? (completion) => after(() => completion)
        : undefined,
  })
  const [top] = state.items
  return {
    ...state,
    // Single-card shape for app builds that predate `items`; token is the item ID
    card: top
      ? {
          title: top.title,
          description: top.reason,
          prompt: top.prompt,
          botId: top.bot.id,
          toolkit: top.toolkit ?? "memory",
          sourceId: top.id,
          sourceQuote: top.quote,
          token: top.id,
        }
      : null,
  }
})
