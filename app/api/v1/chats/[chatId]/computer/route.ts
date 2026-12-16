import { apiRoute } from "@/lib/api"
import { getComputerStatus } from "@/services/chats"

type Context = { params: Promise<{ chatId: string }> }

// Read-only. Does not create or resume the computer. Installed builds never
// call this; they still start from POST /api/v1/chats/:id/desktop.
export const GET = apiRoute<Context>(
  async ({ userId }, _request, { params }) => {
    const computer = await getComputerStatus(userId, (await params).chatId)
    return { computer }
  }
)
