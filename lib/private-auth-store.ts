import { randomUUID } from "node:crypto"
import { and, eq, isNull, sql } from "drizzle-orm"
import { db } from "@/db"
import { computers } from "@/db/schema"
import {
  PRIVATE_BUSY,
  PRIVATE_STALE,
  type PrivateAuth,
} from "./private-auth-policy"

export async function privateComputer(userId: string) {
  const [row] = await db
    .select({ id: computers.sandboxId, auth: computers.privateAuth })
    .from(computers)
    .where(eq(computers.userId, userId))
  return row
}
export async function isPrivateComputer(userId: string) {
  return !!(await privateComputer(userId))?.auth
}

// Called inside the provider operation lock, including for operations queued
// before the user entered private mode. Unknown / detached machines fail closed.
export async function assertOrdinaryComputer(id: string) {
  const [row] = await db
    .select({ auth: computers.privateAuth })
    .from(computers)
    .where(eq(computers.sandboxId, id))
  if (!row || row.auth) throw new Error(PRIVATE_BUSY)
}

export function privateSession(
  chatId: string,
  questionId?: string
): PrivateAuth {
  return {
    chatId,
    viewerChatId: chatId,
    questionId: questionId ?? null,
    viewer: randomUUID(),
    claimed: false,
  }
}

// Compare the full generation AND claim bit. Stale tickets, stale closes,
// retries after replacement and racing finishes cannot change a new session.
export async function changePrivateAuth(
  userId: string,
  id: string,
  old: PrivateAuth | null,
  next: PrivateAuth | null
) {
  const [row] = await db
    .update(computers)
    .set({
      privateAuth: next,
      updatedAt: new Date(),
      lastUsedAt: new Date(),
      leaseRunKey: null,
      leaseChatId: null,
      leaseBotId: null,
      leaseExpiresAt: null,
    })
    .where(
      and(
        eq(computers.userId, userId),
        eq(computers.sandboxId, id),
        old
          ? sql`${computers.privateAuth} = ${JSON.stringify(old)}::jsonb`
          : isNull(computers.privateAuth)
      )
    )
    .returning({ user: computers.userId })
  if (!row) throw new Error(PRIVATE_STALE)
}
