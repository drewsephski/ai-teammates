import { useState } from "react"
import { Trash2Icon } from "lucide-react"
import {
  AlertDialog,
  AlertDialogTrigger,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { DOCUMENT_CHANGED } from "@/lib/bot-documents"

export function DeleteDocument({
  item,
  disabled,
  onDelete,
}: {
  item: { title: string }
  disabled: boolean
  onDelete: () => Promise<boolean>
}) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)

  async function remove() {
    setBusy(true)
    try {
      if (!(await onDelete()))
        toast.add({
          type: "error",
          title: "Couldn't delete the document",
          description: DOCUMENT_CHANGED + " Review it first.",
        })
      else toast.add({ type: "success", title: "Document deleted" })
      setOpen(false)
    } catch {
      toast.add({
        type: "error",
        title: "Couldn't delete the document",
        description: "Try again.",
      })
    } finally {
      setBusy(false)
    }
  }
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) setOpen(next)
      }}
    >
      <AlertDialogTrigger
        disabled={disabled}
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            className="text-muted-foreground"
            aria-label={`Delete ${item.title}`}
          />
        }
      >
        <Trash2Icon />
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="wrap-anywhere">
            Delete “{item.title}”?
          </AlertDialogTitle>
          <AlertDialogDescription>
            This permanently removes the document. Your chat stays unchanged.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={busy}
            onClick={remove}
          >
            {busy && <Spinner />}Delete
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
