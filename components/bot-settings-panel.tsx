"use client"

import {
  createContext,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react"
import dynamic from "next/dynamic"
import { nanoid } from "nanoid"
import { BotDocs } from "@/components/bot-documents/context"
import { XIcon } from "lucide-react"
import type { Bot } from "@/db/schema"
import { useIsMobile } from "@/hooks/use-mobile"
import { BotSettingsForm } from "@/components/bot-settings-form"
import { useDesktopPanel } from "@/components/desktop-panel"
import { Button } from "@/components/ui/button"
import { ResizableHandle, ResizablePanel } from "@/components/ui/resizable"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"

const DocumentsPanel = dynamic(() => import("@/components/bot-documents/panel"))
type DocsView = { key: string; reply?: string }
type SettingsContext = {
  open: boolean
  docs: DocsView | null
  show: () => void
  close: (restoreFocus?: boolean) => void
}
const Settings = createContext<SettingsContext | null>(null)
export function useBotSettings() {
  const context = useContext(Settings)
  if (!context) throw new Error("Bot settings require BotSettingsProvider.")
  return context
}
export function BotSettingsProvider({
  children,
  defaultOpen = false,
  documents = false,
}: {
  children: ReactNode
  defaultOpen?: boolean
  documents?: boolean
}) {
  const [panel, setPanel] = useState<"settings" | DocsView | null>(
    defaultOpen ? "settings" : null
  )
  const desktop = useDesktopPanel()
  const docs = panel === "settings" ? null : panel
  const closeDesktop = desktop.close
  const controls = useMemo(
    () =>
      documents
        ? {
            open: !!docs,
            show(reply?: string) {
              closeDesktop()
              setPanel({ key: nanoid(), reply })
            },
            close() {
              setPanel(null)
              document.getElementById("bot-docs-trigger")?.focus()
            },
          }
        : null,
    [documents, docs, closeDesktop]
  )
  return (
    <Settings
      value={{
        open: panel === "settings",
        docs,
        show: () => {
          desktop.close()
          setPanel("settings")
        },
        close: (restoreFocus = true) => {
          setPanel(null)
          if (restoreFocus)
            document.getElementById("bot-settings-trigger")?.focus()
        },
      }}
    >
      <BotDocs value={controls}>{children}</BotDocs>
    </Settings>
  )
}
export function BotSettingsPanel({ bot }: { bot: Bot }) {
  const { open, close, docs } = useBotSettings()
  const mobile = useIsMobile()
  if (docs)
    return (
      <DocumentsPanel
        key={docs.key}
        botId={bot.id}
        name={bot.name}
        reply={docs.reply}
        mobile={mobile}
      />
    )
  if (!open) return null
  const form = (
    <BotSettingsForm key={bot.id} bot={bot} onDeleted={() => close(false)} />
  )
  if (mobile)
    return (
      <Sheet
        open={open}
        onOpenChange={(next) => {
          if (!next) close(false)
        }}
      >
        <SheetContent
          id="bot-config-panel"
          className="gap-0 data-[side=right]:w-full"
          finalFocus={() => document.getElementById("bot-settings-trigger")}
        >
          <SheetHeader className="shrink-0 border-b border-border/60 pr-12">
            <SheetTitle>Bot settings</SheetTitle>
            <SheetDescription>Identity, role, and appearance.</SheetDescription>
          </SheetHeader>
          {form}
        </SheetContent>
      </Sheet>
    )
  return (
    <>
      <ResizableHandle />
      <ResizablePanel
        id="bot-settings"
        defaultSize="360px"
        minSize="280px"
        maxSize="480px"
      >
        <aside
          id="bot-config-panel"
          aria-labelledby="bot-settings-title"
          className="flex h-full min-h-0 flex-col bg-card"
        >
          <header className="flex h-12 shrink-0 items-center justify-between border-b border-border/60 px-4">
            <h2 id="bot-settings-title" className="text-sm font-medium">
              Bot settings
            </h2>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Close bot settings"
              onClick={() => close()}
            >
              <XIcon />
            </Button>
          </header>
          {form}
        </aside>
      </ResizablePanel>
    </>
  )
}
