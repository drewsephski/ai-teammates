import { apiRoute, readJson } from "@/lib/api"
import { computerControlActionSchema } from "@/lib/computer-control-policy"
import { setComputerControl } from "@/services/chats"

type Context = { params: Promise<{ chatId: string }> }

// take, release, or resume. Does not pause, reset, or replace the sandbox.
export const POST = apiRoute<Context>(
  async ({ userId }, request, { params }) => {
    const { action, viewerId, leaseId } = computerControlActionSchema.parse(
      await readJson(request)
    )
    return setComputerControl(userId, (await params).chatId, action, {
      signal: request.signal,
      viewerId,
      leaseId,
    })
  }
)
