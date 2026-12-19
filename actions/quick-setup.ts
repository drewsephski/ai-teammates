"use server"

import { auth } from "@clerk/nextjs/server"
import { revalidatePath } from "next/cache"
import type { QuickSetupInput } from "@/lib/quick-setup-input"
import * as setup from "@/services/quick-setup"

async function caller() {
  const { isAuthenticated, userId, has } = await auth()
  if (!isAuthenticated) throw new Error("Unauthorized")
  return { userId, has }
}

export async function loadQuickSetup() {
  return setup.getQuickSetup((await caller()).userId)
}

export async function loadSetupApps(input: setup.CatalogQuery) {
  return setup.setupCatalog((await caller()).userId, input)
}

export async function runQuickSetup(input: QuickSetupInput) {
  const result = await setup.completeQuickSetup(await caller(), input)
  if (result.ok) revalidatePath("/", "layout")
  return result
}
