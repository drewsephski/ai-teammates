import { NextResponse } from "next/server"
import { documentCreateSchema } from "@/db/schema"
import { apiRoute, readJson } from "@/lib/api"
import { createDocument, listDocuments } from "@/services/bot-documents"

type Context = { params: Promise<{ botId: string }> }

export const GET = apiRoute<Context>(
  async ({ userId }, _request, { params }) => {
    return { documents: await listDocuments(userId, (await params).botId) }
  }
)

export const POST = apiRoute<Context>(
  async ({ userId }, request, { params }) => {
    const input = documentCreateSchema.parse(await readJson(request))
    const document = await createDocument(userId, (await params).botId, input)
    return NextResponse.json({ document }, { status: 201 })
  }
)
