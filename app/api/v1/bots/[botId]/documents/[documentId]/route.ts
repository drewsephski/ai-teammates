import { documentUpdateSchema, documentVersionSchema } from "@/db/schema"
import { apiRoute, readJson } from "@/lib/api"
import { HttpError } from "@/lib/api-response"
import { DOCUMENT_CHANGED } from "@/lib/bot-documents"
import {
  getDocument,
  updateDocument,
  deleteDocument,
} from "@/services/bot-documents"

type Context = { params: Promise<{ botId: string; documentId: string }> }

export const GET = apiRoute<Context>(
  async ({ userId }, _request, { params }) => {
    const { botId, documentId } = await params
    return { document: await getDocument(userId, botId, documentId) }
  }
)

export const PATCH = apiRoute<Context>(
  async ({ userId }, request, { params }) => {
    const { botId, documentId } = await params
    const input = documentUpdateSchema.parse(await readJson(request))
    const document = await updateDocument(userId, botId, documentId, input)
    if (!document) throw new HttpError(409, "conflict", DOCUMENT_CHANGED)
    return { document }
  }
)

export const DELETE = apiRoute<Context>(
  async ({ userId }, request, { params }) => {
    const { botId, documentId } = await params
    const { revision } = documentVersionSchema.parse(await readJson(request))
    if (!(await deleteDocument(userId, botId, documentId, revision)))
      throw new HttpError(409, "conflict", DOCUMENT_CHANGED)
    return { ok: true }
  }
)
