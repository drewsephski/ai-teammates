import { useEffect, useState } from "react"
import {
  CopyPlusIcon,
  FileTextIcon,
  NotebookPenIcon,
  PlusIcon,
  TriangleAlertIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import type { BotDocument } from "@/db/schema"
import { documentTitle, notesTemplate } from "@/lib/bot-documents"
import {
  createDraft,
  pendingDrafts,
  type DocumentsApi,
  type Draft,
} from "./draft"
import { DeleteDocument } from "./remove"

type Summary = Omit<BotDocument, "body">

export function DocumentList({
  api,
  botId,
  onOpen,
}: {
  api: DocumentsApi
  botId: string
  onOpen: (draft: Draft) => void
}) {
  const [items, setItems] = useState<Summary[]>()
  const [unsaved, setUnsaved] = useState<Draft[]>([])
  const [loading, setLoading] = useState<string>()
  const [failed, setFailed] = useState(false)
  const [reload, setReload] = useState(0)
  useEffect(() => {
    let active = true
    async function load() {
      const drafts = pendingDrafts(botId)
      await Promise.all(drafts.map((draft) => draft.flushPending()))
      if (!active) return
      setUnsaved(pendingDrafts(botId))
      const result = await api.listDocuments(botId)
      if (active) setItems(result)
    }
    load().catch(() => {
      if (active) setFailed(true)
    })
    return () => {
      active = false
    }
  }, [api, botId, reload])

  async function edit(id: string, duplicate = false) {
    setLoading(id)
    try {
      const doc = await api.getDocument(botId, id)
      const initial = duplicate
        ? { title: documentTitle(`Copy of ${doc.title}`), body: doc.body }
        : doc
      onOpen(createDraft(api, botId, initial))
    } catch {
      toast.add({
        type: "error",
        title: "Couldn't open the document",
        description: "Refresh the list and try again.",
      })
      setReload((value) => value + 1)
    } finally {
      setLoading(undefined)
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap gap-2 p-4">
        <Button
          autoFocus
          size="sm"
          disabled={!!loading}
          onClick={() =>
            onOpen(createDraft(api, botId, { title: "", body: "" }))
          }
        >
          <PlusIcon />
          New doc
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={!!loading}
          onClick={() => onOpen(createDraft(api, botId, notesTemplate))}
        >
          <NotebookPenIcon />
          Notes template
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto px-2 pb-4">
        {unsaved.map((draft) => (
          <Button
            key={draft.key}
            variant="ghost"
            disabled={!!loading}
            className="w-full justify-start"
            onClick={() => onOpen(draft)}
          >
            <TriangleAlertIcon />
            <span className="truncate">
              Unsaved ·{" "}
              {draft.current().title || documentTitle(draft.current().body)}
            </span>
          </Button>
        ))}
        {failed ? (
          <div role="alert" className="space-y-3 p-3 text-sm">
            Couldn&apos;t load your docs.{" "}
            <Button
              size="xs"
              variant="secondary"
              onClick={() => {
                setFailed(false)
                setReload((value) => value + 1)
              }}
            >
              Try again
            </Button>
          </div>
        ) : !items ? (
          <div
            role="status"
            className="flex items-center gap-2 p-3 text-sm text-muted-foreground"
          >
            <Spinner />
            Loading docs…
          </div>
        ) : !items.length && !unsaved.length ? (
          <div className="mx-auto max-w-64 px-2 py-12 text-center text-sm">
            <FileTextIcon className="mx-auto mb-3 size-6 text-muted-foreground" />
            <p className="font-medium">No docs yet</p>
            <p className="mt-1 text-pretty text-muted-foreground">
              Start a document here or choose Save to Docs under a reply.
            </p>
          </div>
        ) : (
          items.map((item) => (
            <div
              key={item.id}
              className="flex items-center gap-1 rounded-xl pr-2 focus-within:bg-muted/50 hover:bg-muted/50"
            >
              <button
                type="button"
                disabled={!!loading}
                className="flex min-w-0 flex-1 items-center gap-3 rounded-xl p-3 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => edit(item.id)}
              >
                {loading === item.id ? (
                  <Spinner />
                ) : (
                  <FileTextIcon className="size-4 shrink-0 text-muted-foreground" />
                )}
                <span className="min-w-0">
                  <span className="block truncate font-medium">
                    {item.title}
                  </span>
                  <time
                    dateTime={item.updatedAt.toISOString()}
                    className="block truncate text-xs text-muted-foreground"
                  >
                    {item.updatedAt.toLocaleString(undefined, {
                      dateStyle: "medium",
                      timeStyle: "short",
                    })}
                  </time>
                </span>
              </button>
              <Button
                variant="ghost"
                size="icon-sm"
                className="text-muted-foreground"
                aria-label={`Duplicate ${item.title}`}
                title="Duplicate document"
                disabled={!!loading}
                onClick={() => edit(item.id, true)}
              >
                <CopyPlusIcon />
              </Button>
              <DeleteDocument
                item={item}
                disabled={
                  !!loading || unsaved.some((d) => d.document()?.id === item.id)
                }
                onDelete={async () => {
                  const removed = await api.deleteDocument(
                    botId,
                    item.id,
                    item.revision
                  )
                  if (removed)
                    setItems((list) =>
                      list?.filter((doc) => doc.id !== item.id)
                    )
                  else setReload((value) => value + 1)
                  return removed
                }}
              />
            </div>
          ))
        )}
      </div>
      <p className="shrink-0 border-t border-border/60 px-4 py-3 text-xs text-muted-foreground">
        Docs stay with this bot and out of its memory.
      </p>
    </div>
  )
}
