"use client"

import { useContext, useState } from "react"
import { XIcon } from "lucide-react"

import * as api from "@/actions/bot-documents"
import { Button } from "@/components/ui/button"
import { ResizableHandle, ResizablePanel } from "@/components/ui/resizable"
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet"
import { documentTitle } from "@/lib/bot-documents"
import { BotDocs } from "./context"
import { createDraft, type Draft } from "./draft"
import { DocumentEditor } from "./editor"
import { DocumentList } from "./list"

export default function DocumentsPanel({
  botId,
  name,
  reply,
  mobile,
}: {
  botId: string
  name: string
  reply?: string
  mobile: boolean
}) {
  const controls = useContext(BotDocs)
  const [draft, setDraft] = useState<Draft | null>(() =>
    reply
      ? createDraft(api, botId, { title: documentTitle(reply), body: reply })
      : null
  )
  if (!controls) return null

  const content = (
    <>
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border/60 px-4">
        <h2 id="bot-docs-title" className="shrink-0 text-sm font-medium">
          Docs
        </h2>
        <span className="truncate text-xs text-muted-foreground">{name}</span>
        <Button
          className="ml-auto"
          variant="ghost"
          size="icon-sm"
          aria-label="Close docs"
          onClick={controls.close}
        >
          <XIcon />
        </Button>
      </header>
      {draft ? (
        <DocumentEditor
          key={draft.key}
          draft={draft}
          onBack={() => setDraft(null)}
        />
      ) : (
        <DocumentList api={api} botId={botId} onOpen={setDraft} />
      )}
    </>
  )

  if (mobile)
    return (
      <Sheet
        open
        onOpenChange={(open) => {
          if (!open) controls.close()
        }}
      >
        <SheetContent
          id="bot-docs-panel"
          showCloseButton={false}
          className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-none"
          finalFocus={() => document.getElementById("bot-docs-trigger")}
        >
          <SheetTitle className="sr-only">Docs for {name}</SheetTitle>
          {content}
        </SheetContent>
      </Sheet>
    )
  return (
    <>
      <ResizableHandle />
      <ResizablePanel
        id="bot-documents"
        defaultSize="420px"
        minSize="300px"
        maxSize="640px"
      >
        <aside
          id="bot-docs-panel"
          aria-labelledby="bot-docs-title"
          className="flex h-full min-h-0 flex-col bg-card"
        >
          {content}
        </aside>
      </ResizablePanel>
    </>
  )
}
