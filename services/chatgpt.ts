import { and, eq } from "drizzle-orm"

import { db } from "@/db"
import { chatgptConnections, chatgptPreferenceSchema } from "@/db/schema"
import { disconnectChatGPT, getChatGPTStatus } from "@/lib/chatgpt-connection"
import { getChatGPTModels } from "@/lib/chatgpt-model"
import {
  CHATGPT_LIMIT_ERROR,
  CHATGPT_RECONNECT_ERROR,
} from "@/lib/chatgpt-policy"

export { disconnectChatGPT, getChatGPTStatus }

// Only return safe, actionable errors to clients, including in production
// where server action exceptions have their messages stripped.
export async function listChatGPTModels(userId: string) {
  try {
    const models = await getChatGPTModels(userId)
    if (models.length) return { ok: true as const, models }
    return {
      ok: false as const,
      message: "No models are available on this ChatGPT plan.",
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : ""
    return {
      ok: false as const,
      message:
        message === CHATGPT_RECONNECT_ERROR
          ? "Reconnect ChatGPT and try again."
          : message === CHATGPT_LIMIT_ERROR
            ? "Check your ChatGPT usage limit and try again."
            : "Couldn’t load ChatGPT models. Try again.",
    }
  }
}

export async function saveChatGPTPreference(userId: string, input: unknown) {
  const values = chatgptPreferenceSchema.parse(input)
  // A model lookup can rotate the credentials and update the row. Read the
  // version after validation. Opting out must work even during an outage.
  if (values.enabled) {
    const catalog = await listChatGPTModels(userId)
    if (!catalog.ok) return catalog
    if (
      values.model &&
      !catalog.models.some((model) => model.id === values.model)
    )
      return {
        ok: false as const,
        message: "Choose an available ChatGPT model.",
      }
  }

  const connection = await db.query.chatgptConnections.findFirst({
    where: eq(chatgptConnections.userId, userId),
    columns: { updatedAt: true },
  })
  if (
    !connection ||
    (values.enabled && !(await getChatGPTStatus(userId)).authorized)
  )
    return { ok: false as const, message: "Reconnect ChatGPT and try again." }

  const [saved] = await db
    .update(chatgptConnections)
    .set({ ...values, updatedAt: new Date() })
    .where(
      and(
        eq(chatgptConnections.userId, userId),
        eq(chatgptConnections.updatedAt, connection.updatedAt)
      )
    )
    .returning({
      enabled: chatgptConnections.enabled,
      model: chatgptConnections.model,
    })
  if (!saved)
    return {
      ok: false as const,
      message: "Your connection changed. Refresh and try again.",
    }
  return { ok: true as const, ...saved }
}
