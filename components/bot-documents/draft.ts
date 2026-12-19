import { nanoid } from "nanoid"
import type * as actions from "@/actions/bot-documents"
import { toast } from "@/components/ui/toast"
import {
  documentFieldsSchema,
  type BotDocument,
  type DocumentFields,
} from "@/db/schema"
import { documentTitle } from "@/lib/bot-documents"

export type DocumentsApi = typeof actions
export type Draft = ReturnType<typeof createDraft>

// Retain unsent edits across client-side navigation without writing private
// documents to disk. Only dirty drafts live here, scoped to a single bot.
const pending = new Set<Draft>()
export function pendingDrafts(botId: string) {
  return Array.from(pending).filter((draft) => draft.botId === botId)
}

function warnOnExit(event: BeforeUnloadEvent) {
  event.preventDefault()
  event.returnValue = true
}

type SaveState =
  "new" | "changed" | "saving" | "saved" | "failed" | "conflict" | "invalid"

export function createDraft(
  api: DocumentsApi,
  botId: string,
  initial: DocumentFields | BotDocument
) {
  let saved = "id" in initial ? initial : null
  let values: DocumentFields = { title: initial.title, body: initial.body }
  let status: SaveState = saved ? "saved" : "new"
  let timer: ReturnType<typeof setTimeout> | undefined
  let saving: Promise<void> | undefined
  let requestId = nanoid()
  const listeners = new Set<() => void>()

  function publish(next: SaveState) {
    status = next
    if (next === "saved") {
      pending.delete(draft)
      if (!pending.size) window.removeEventListener("beforeunload", warnOnExit)
    } else {
      pending.add(draft)
      window.addEventListener("beforeunload", warnOnExit)
      if (
        !listeners.size &&
        (next === "failed" || next === "invalid" || next === "conflict")
      ) {
        toast.add({
          type: "error",
          title: "Couldn't save the document",
          description:
            "Reopen Docs in this bot’s chat to recover your edits before closing this tab.",
        })
      }
    }
    for (const notify of listeners) notify()
  }

  async function write() {
    // Serialize saves. If typing continued during a request, send the latest
    // snapshot against the revision just acknowledged, never an older one.
    for (;;) {
      const snapshot = values
      const parsed = documentFieldsSchema.safeParse(snapshot)
      if (!parsed.success) return publish("invalid")
      publish("saving")
      const data = parsed.data
      const result = saved
        ? await api.updateDocument(botId, saved.id, {
            ...data,
            revision: saved.revision,
          })
        : await api.createDocument(botId, { ...data, requestId })
      if (!result) return publish("conflict")
      saved = result
      // A lost create response followed by a retry with newer text may
      // return the original row. Never claim those edits were persisted.
      if (
        result.title !== (data.title || documentTitle(data.body)) ||
        result.body !== data.body
      )
        return publish("conflict")
      if (values === snapshot) return publish("saved")
    }
  }

  function flush() {
    clearTimeout(timer)
    if (saving) return saving
    if (status !== "changed" && status !== "failed") return
    saving = write()
      .catch(() => publish("failed"))
      .finally(() => {
        saving = undefined
      })
    return saving
  }

  function flushPending() {
    if (status === "changed" || status === "saving") return flush()
  }

  const draft = {
    botId,
    key: requestId,
    current: () => values,
    document: () => saved,
    status: () => status,
    subscribe(notify: () => void) {
      listeners.add(notify)
      return () => {
        listeners.delete(notify)
      }
    },
    change(next: DocumentFields) {
      values = next
      if (status === "conflict" || status === "saving") return
      clearTimeout(timer)
      publish("changed")
      timer = setTimeout(flush, 750)
    },
    flush,
    flushPending,
    start() {
      if (status === "new" && (values.body || values.title)) {
        publish("changed")
        void flush()
      }
    },
    saveCopy() {
      saved = null
      requestId = nanoid()
      publish("changed")
      void flush()
    },
    discard() {
      clearTimeout(timer)
      publish("saved")
    },
  }
  return draft
}
