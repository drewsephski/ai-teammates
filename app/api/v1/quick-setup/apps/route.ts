import { apiRoute } from "@/lib/api"
import { setupCatalog } from "@/services/quick-setup"

export const GET = apiRoute(async ({ userId }, request) => {
  const params = request.nextUrl.searchParams
  const slugs = params.getAll("slug")
  return setupCatalog(
    userId,
    slugs.length
      ? { slugs }
      : {
          search: params.get("search") ?? "",
          cursor: params.get("cursor") ?? undefined,
        }
  )
})
