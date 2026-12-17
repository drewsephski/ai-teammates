import { apiRoute, readJson } from "@/lib/api"
import { desktopSocketUrl } from "@/lib/api-response"
import { websiteAuth } from "@/services/private-auth"

type Context = { params: Promise<{ chatId: string }> }
export const POST = apiRoute<Context>(
  async ({ userId }, request, { params }) => {
    const result = await websiteAuth(
      userId,
      (await params).chatId,
      await readJson(request)
    )
    return result.url
      ? { ...result, url: desktopSocketUrl(request.headers, result.url) }
      : result
  }
)
