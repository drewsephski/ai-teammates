import { auth } from "@clerk/nextjs/server"

import * as service from "@/services/chats"

export async function getSidebarPreferences() {
  const { isAuthenticated, userId } = await auth()
  if (!isAuthenticated) throw new Error("Unauthorized")
  return service.getSidebarPreferences(userId)
}
