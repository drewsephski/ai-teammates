import { randomUUID } from "node:crypto"
import { findChat } from "./chats"
import { privateOperations, withPrivateDesktop } from "@/lib/e2b"
import {
  privateComputer,
  privateSession,
  changePrivateAuth,
} from "@/lib/private-auth-store"
import {
  assertPrivateSignInEntryEnabled,
  privateRequest,
  PRIVATE_BUSY,
  PRIVATE_STALE,
  type PrivateResult,
} from "@/lib/private-auth-policy"
import { createDesktopTicket } from "@/lib/desktop-ticket"

type Operations = ReturnType<typeof privateOperations>
type Run = (
  userId: string,
  id: string,
  operation: (ops: Operations) => Promise<PrivateResult>,
  resume: boolean
) => Promise<PrivateResult>

const runPrivate: Run = (userId, id, operation, resume) =>
  withPrivateDesktop(
    userId,
    id,
    (sandbox) => operation(privateOperations(sandbox)),
    resume
  )

// The owner can recover even if the original chat or bot has been deleted.
// Only the original question can continue. Other chats can only cancel.
export async function websiteAuth(
  userId: string,
  chatId: string,
  input: unknown,
  run: Run = runPrivate,
  ticketKey = process.env.CLERK_SECRET_KEY ?? "",
  entryEnabled?: boolean
): Promise<PrivateResult> {
  const request = privateRequest.parse(input)
  if (!(await findChat(userId, chatId))) throw new Error("Chat not found")
  const row = await privateComputer(userId)
  if (request.action === "status")
    return row?.auth ? { viewer: row.auth.viewer } : {}
  if (request.action === "start" && !row?.auth)
    assertPrivateSignInEntryEnabled(entryEnabled)
  if (request.action !== "start" && row?.auth?.viewer !== request.viewer)
    throw new Error(PRIVATE_STALE)
  const id = row?.id
  if (!id) throw new Error("Your computer has not been provisioned yet.")
  return run(
    userId,
    id,
    async (ops) => {
      const current = await privateComputer(userId)
      if (current?.id !== id) throw new Error(PRIVATE_STALE)
      const old = current.auth
      // Recheck under the provider lock. Recovery cannot create a new hold
      // if someone cleaned up the previous one while starting this request.
      if (request.action === "start" && !old)
        assertPrivateSignInEntryEnabled(entryEnabled)
      if (request.action === "start" || request.action === "reconnect") {
        if (
          request.action === "start" &&
          old &&
          (old.chatId !== chatId ||
            old.questionId !== (request.questionId ?? null))
        )
          throw new Error(PRIVATE_BUSY)
        if (request.action === "reconnect" && old?.viewer !== request.viewer)
          throw new Error(PRIVATE_STALE)
        await ops.check()
        const next = old
          ? {
              ...old,
              viewerChatId: chatId,
              viewer: randomUUID(),
              claimed: false,
            }
          : privateSession(
              chatId,
              request.action === "start" ? request.questionId : undefined
            )
        // Rotate and persist BEFORE touching the display. Losing any following
        // response leaves a recoverable hold, never a silently unlocked desktop.
        await changePrivateAuth(userId, id, old, next)
        await ops.prepare()
        const { ticket } = createDesktopTicket(
          { userId, chatId, privateViewer: next.viewer },
          ticketKey
        )
        return {
          viewer: next.viewer,
          ...(await ops.site()),
          url: `/api/chats/${encodeURIComponent(chatId)}/desktop?ticket=${ticket}`,
        }
      }
      if (!old || old.viewerChatId !== chatId || old.viewer !== request.viewer)
        throw new Error(PRIVATE_STALE)
      if (request.action === "site") return ops.site()
      if (request.action === "settings") {
        await ops.settings()
        return {}
      }
      if (
        request.outcome === "continue" &&
        (chatId !== old.chatId || !old.claimed)
      )
        throw new Error(PRIVATE_STALE)
      await ops.cleanup()
      await changePrivateAuth(userId, id, old, null)
      return { finished: true }
    },
    request.action !== "site"
  )
}
