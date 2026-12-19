import { revalidatePath } from "next/cache"
import { NextResponse } from "next/server"
import { apiRoute, readJson } from "@/lib/api"
import { quickSetupSchema } from "@/lib/quick-setup-input"
import { completeQuickSetup, getQuickSetup } from "@/services/quick-setup"

export const GET = apiRoute(async ({ userId }) => ({
  setup: await getQuickSetup(userId),
}))
export const POST = apiRoute(async (caller, request) => {
  const result = await completeQuickSetup(
    caller,
    quickSetupSchema.parse(await readJson(request))
  )
  if (!result.ok) return result
  revalidatePath("/", "layout")
  return NextResponse.json(result, { status: 201 })
})
