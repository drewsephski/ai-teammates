import { nanoid } from "nanoid"
import type { GroupChatInsert } from "@/db/schema"

// Scoped to one open form. A lost reply may follow a committed write.
export function groupCreateRequest(makeId: () => string = nanoid) {
  let pending: { key: string; id: string } | undefined
  let busy = false
  return {
    dismiss() {
      pending = undefined
      busy = false
    },
    async submit<T>(
      values: GroupChatInsert,
      save: (values: GroupChatInsert, id: string) => Promise<T>
    ) {
      if (busy) return
      const key = JSON.stringify([values.name, values.botIds])
      if (pending?.key !== key) pending = { key, id: makeId() }
      const intent = pending
      busy = true
      try {
        const saved = await save(values, intent.id)
        if (pending !== intent) return
        pending = undefined
        busy = false
        return saved
      } catch (error) {
        if (pending !== intent) return
        busy = false
        throw error
      }
    },
  }
}
