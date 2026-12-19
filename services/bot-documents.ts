import { and, desc, eq, sql } from "drizzle-orm"
import { z } from "zod"

import { db } from "@/db"
import {
  botDocuments as docs,
  bots,
  documentCreateSchema,
  documentVersionSchema,
  documentUpdateSchema,
  type DocumentCreate,
  type DocumentUpdate,
} from "@/db/schema"
import { documentTitle } from "@/lib/bot-documents"
import { teamOperationId } from "@/lib/team-policy"

const summary = {
  id: docs.id,
  title: docs.title,
  revision: docs.revision,
  updatedAt: docs.updatedAt,
}
const fields = { ...summary, body: docs.body }
const idSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[a-zA-Z0-9_-]+$/)

async function assertOwner(userId: string, botId: string) {
  const [bot] = await db
    .select({ id: bots.id })
    .from(bots)
    .where(and(eq(bots.id, idSchema.parse(botId)), eq(bots.userId, userId)))
  if (!bot) throw new Error("Bot not found")
}

function owned(userId: string, botId: string, id: string) {
  return and(
    eq(docs.userId, userId),
    eq(docs.botId, idSchema.parse(botId)),
    eq(docs.id, idSchema.parse(id))
  )
}

export async function listDocuments(userId: string, botId: string) {
  await assertOwner(userId, botId)
  return db
    .select(summary)
    .from(docs)
    .where(and(eq(docs.userId, userId), eq(docs.botId, botId)))
    .orderBy(desc(docs.updatedAt), desc(docs.id))
}

export async function getDocument(userId: string, botId: string, id: string) {
  const [doc] = await db
    .select(fields)
    .from(docs)
    .where(owned(userId, botId, id))
  if (!doc) throw new Error("Document not found")
  return doc
}

export async function createDocument(
  userId: string,
  botId: string,
  input: DocumentCreate
) {
  const { requestId, title, body } = documentCreateSchema.parse(input)
  await assertOwner(userId, botId)
  const id = teamOperationId(userId, `bot-document:${botId}`, requestId)
  const [doc] = await db
    .insert(docs)
    .values({ id, userId, botId, title: title || documentTitle(body), body })
    .onConflictDoNothing()
    .returning(fields)
  return doc ?? getDocument(userId, botId, id)
}

export async function updateDocument(
  userId: string,
  botId: string,
  id: string,
  input: DocumentUpdate
) {
  const { revision, title, body } = documentUpdateSchema.parse(input)
  const name = title || documentTitle(body)
  const [doc] = await db
    .update(docs)
    .set({
      title: name,
      body,
      revision: sql`${docs.revision} + 1`,
      updatedAt: sql`now()`,
    })
    .where(and(owned(userId, botId, id), eq(docs.revision, revision)))
    .returning(fields)
  if (doc) return doc
  // If a response was lost after commit, retrying the same edit is safe.
  const latest = await getDocument(userId, botId, id)
  return latest.title === name && latest.body === body ? latest : null
}

export async function deleteDocument(
  userId: string,
  botId: string,
  id: string,
  revision: number
) {
  documentVersionSchema.parse({ revision })
  const [removed] = await db
    .delete(docs)
    .where(and(owned(userId, botId, id), eq(docs.revision, revision)))
    .returning({ id: docs.id })
  if (removed) return true
  await getDocument(userId, botId, id)
  return false
}
