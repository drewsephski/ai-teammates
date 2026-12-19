"use server"

import { auth } from "@clerk/nextjs/server"
import type { DocumentCreate, DocumentUpdate } from "@/db/schema"
import * as service from "@/services/bot-documents"

async function signedIn() {
  const { isAuthenticated, userId } = await auth()
  if (!isAuthenticated) throw new Error("Unauthorized")
  return userId
}

// The panel fetches its own uncached list on open. No server-rendered chat
// data depends on documents, so an autosave needn't refresh the transcript.
export async function listDocuments(botId: string) {
  return service.listDocuments(await signedIn(), botId)
}
export async function getDocument(botId: string, id: string) {
  return service.getDocument(await signedIn(), botId, id)
}
export async function createDocument(botId: string, input: DocumentCreate) {
  return service.createDocument(await signedIn(), botId, input)
}
export async function updateDocument(
  botId: string,
  id: string,
  input: DocumentUpdate
) {
  return service.updateDocument(await signedIn(), botId, id, input)
}
export async function deleteDocument(
  botId: string,
  id: string,
  revision: number
) {
  return service.deleteDocument(await signedIn(), botId, id, revision)
}
