import { chatGPTConfig } from "@/lib/chatgpt-config"

// Public so a signed-out app can decide whether to offer web registration.
export function GET() {
  return Response.json(
    { available: !!chatGPTConfig() },
    {
      headers: { "Cache-Control": "no-store" },
    }
  )
}
