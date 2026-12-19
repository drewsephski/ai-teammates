"use client"

import { lazy, Suspense, useEffect, useRef, useState } from "react"
import { WandSparklesIcon } from "lucide-react"
import {
  loadQuickSetup,
  loadSetupApps,
  runQuickSetup,
} from "@/actions/quick-setup"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import type { SetupContext } from "@/lib/quick-setup"
import { trackSetup } from "./events"

const SetupFlow = lazy(() =>
  import("./flow").then((module) => ({ default: module.SetupFlow }))
)

export function WorkspaceSetup({ primary = false }: { primary?: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <SetupDialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={<Button size="lg" variant={primary ? "default" : "outline"} />}
      >
        <WandSparklesIcon />
        Set up a bot for me
      </DialogTrigger>
    </SetupDialog>
  )
}

export function SetupDialog({
  open,
  onOpenChange,
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  children?: React.ReactNode
}) {
  const [context, setContext] = useState<SetupContext>()
  const [failed, setFailed] = useState(false)
  const [revision, setRevision] = useState(0)
  const step = useRef("job")
  useEffect(() => {
    if (!open) return
    let current = true
    const timer = setTimeout(() => {
      if (!revision) trackSetup("setup_started")
      loadQuickSetup()
        .then((result) => {
          if (current) setContext(result)
        })
        .catch(() => {
          if (current) setFailed(true)
        })
    }, 0)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [open, revision])
  function skip() {
    if (step.current === "confirmed") return
    trackSetup("setup_skipped", { step: step.current })
    close()
  }
  function close() {
    onOpenChange(false)
    setContext(undefined)
    setFailed(false)
    setRevision(0)
    step.current = "job"
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => (next ? onOpenChange(true) : skip())}
    >
      {children}
      <DialogContent
        showCloseButton={false}
        scrollable={false}
        className="flex max-h-[95dvh] max-w-[calc(100%-1rem)] flex-col gap-0 overflow-hidden p-0 data-[nested-dialog-open]:opacity-0 sm:max-w-xl"
      >
        <DialogDescription className="sr-only">
          Choose a job, personalize your bot, then review it.
        </DialogDescription>
        {context ? (
          <Suspense
            fallback={<DialogTitle className="p-6">Loading setup…</DialogTitle>}
          >
            <SetupFlow
              context={context}
              load={loadSetupApps}
              run={async (input) => {
                const result = await runQuickSetup(input)
                // The sidebar stays mounted when the new chat opens.
                if (result.ok) close()
                return result
              }}
              onStep={(value) => {
                step.current = value
              }}
              skip={skip}
            />
          </Suspense>
        ) : (
          <div className="space-y-4 p-6">
            <DialogTitle>Set up a bot for me</DialogTitle>
            {failed ? (
              <>
                <p role="alert">Couldn’t load setup.</p>
                <Button
                  size="lg"
                  onClick={() => {
                    setFailed(false)
                    setRevision((r) => r + 1)
                  }}
                >
                  Try again
                </Button>
              </>
            ) : (
              <p role="status">Loading setup…</p>
            )}
            <Button size="lg" variant="ghost" onClick={skip}>
              Cancel
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
