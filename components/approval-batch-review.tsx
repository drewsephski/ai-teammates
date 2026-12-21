"use client"

import { useEffect, useSyncExternalStore } from "react"
import type { reviewApprovalBatch } from "@/actions/approvals"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog"
import type { EmailContent, EmailDraft } from "@/lib/email-draft"

export type BatchItems = Awaited<ReturnType<typeof reviewApprovalBatch>>

// Only mounted draft editors register blockers. Never store message text here.
const blockers = new Map<string, Set<symbol>>()
const listeners = new Set<() => void>()
function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
export function batchBlocked(id: string | null) {
  return !!id && blockers.has(id)
}
export function useBatchBlocked(id: string | null) {
  return useSyncExternalStore(
    subscribe,
    () => batchBlocked(id),
    () => false
  )
}
export function useDraftBlocker(batchId: string | null, blocked: boolean) {
  useEffect(() => {
    if (!batchId || !blocked) return
    const token = Symbol()
    const set = blockers.get(batchId) ?? new Set<symbol>()
    set.add(token)
    blockers.set(batchId, set)
    listeners.forEach((fn) => fn())
    return () => {
      set.delete(token)
      if (!set.size) blockers.delete(batchId)
      listeners.forEach((fn) => fn())
    }
  }, [batchId, blocked])
}

export function EmailSummary({
  draft,
}: {
  draft: EmailContent & Partial<EmailDraft>
}) {
  return (
    <div className="space-y-1 text-sm break-words">
      {draft.from && <div>From {draft.from}</div>}
      {draft.inReplyTo && <div>In reply to {draft.inReplyTo}</div>}
      <div>To {draft.to}</div>
      {draft.cc && <div>Cc {draft.cc}</div>}
      {draft.bcc && <div>Bcc {draft.bcc}</div>}
      <strong className="block">{draft.subject}</strong>
      <p className="whitespace-pre-wrap">{draft.body}</p>
    </div>
  )
}

export function ApprovalBatchReview({
  items,
  disabled,
  confirm,
  cancel,
}: {
  items: BatchItems
  disabled: boolean
  confirm: () => void
  cancel: () => void
}) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) cancel()
      }}
    >
      <DialogContent className="sm:max-w-lg" scrollable={false}>
        <DialogTitle>Review requests</DialogTitle>
        <DialogDescription>
          Check each saved email and action before approving.
        </DialogDescription>
        <div className="max-h-[55svh] space-y-3 overflow-auto">
          {items.map((item) => (
            <section key={item.id} className="rounded-xl bg-muted p-3">
              {item.emailDraft ? (
                <EmailSummary draft={item.emailDraft} />
              ) : (
                item.summary
              )}
            </section>
          ))}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={cancel}>
            Cancel
          </Button>
          <Button disabled={disabled} onClick={confirm}>
            Confirm {items.length} requests
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
