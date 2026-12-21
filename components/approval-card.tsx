"use client"

import { lazy, Suspense, useCallback, useEffect, useState } from "react"
import { useApprovalBatchStatus } from "@/hooks/use-approval-batch-status"
import { MonitorIcon, ShieldCheckIcon } from "lucide-react"

import {
  approvalActionLabel,
  approvalPreviewSrc,
} from "@/components/approval-text"
import {
  ApprovalBatchReview,
  batchBlocked,
  useBatchBlocked,
  type BatchItems,
} from "./approval-batch-review"
import { EmailDraftCard } from "@/components/email-draft-card"
import type { EmailDraft } from "@/lib/email-draft"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import type { ApprovalDecision } from "@/db/schema"

// Loaded on demand: chat code that never shows an approval (and its tests)
// shouldn't pull the server action module in
const actions = () => import("@/actions/approvals")
const readStatus = async (batchId: string | null, ids: string[]) =>
  (await actions()).approvalBatchStatus(batchId, ids)
type Actions = Pick<
  Awaited<ReturnType<typeof actions>>,
  "getApproval" | "decideApproval" | "actOnEmailDraft"
> &
  Partial<
    Pick<
      Awaited<ReturnType<typeof actions>>,
      "approvalBatchStatus" | "decideApprovalBatch" | "reviewApprovalBatch"
    >
  >

type State =
  | "loading"
  | "pending"
  | "approved"
  | "denied"
  | "expired"
  | "running"
  | "executed"
  | "failed"
  | "unavailable"

const settled: Partial<Record<State, string>> = {
  approved: "Approved",
  running: "Approved. The outcome wasn't confirmed; check with the bot",
  executed: "Approved and done",
  failed: "Approved, but it didn't go through",
  denied: "Declined",
  expired: "Expired",
  unavailable: "No longer available",
}

// What the card learns from the request itself. A computer approval holds a
// step on the bot's computer: no "Always allow", a hostname and a screenshot.
type Detail = {
  kind?: "app" | "computer"
  hostname?: string | null
  action?: string | null
  alwaysAllowed?: boolean
  preview?: string | null
  // A held shell command, shown exactly as it will run
  command?: string | null
}

// The screenshot the bot asked about, small until the person wants a closer look
function ApprovalPreview({ src, alt }: { src: string; alt: string }) {
  return (
    <Dialog>
      <DialogTrigger
        aria-label="Enlarge the screenshot"
        className="block w-full cursor-zoom-in overflow-hidden rounded-lg ring-1 ring-foreground/10 outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {/* A data URL from the server: next/image has nothing to optimise */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={src}
          alt={alt}
          className="max-h-48 w-full object-cover object-top"
        />
      </DialogTrigger>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Screenshot</DialogTitle>
          <DialogDescription>{alt}</DialogDescription>
        </DialogHeader>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt={alt} className="w-full rounded-lg" />
      </DialogContent>
    </Dialog>
  )
}

// An external action a bot is holding for the owner. The card reads the
// request's current state, so it stays right after a reload or a decision
// made on another device.
type Props = {
  approvalId: string
  summary: string
  toolkit?: string
  /** Injected in tests; defaults to the approvals server actions. */
  api?: Actions
  onResume?: (inputSeq?: number) => void
}
export function ApprovalCard(props: Props) {
  return props.api ? (
    <RequestCard key={props.approvalId} {...props} session="injected" />
  ) : (
    <Suspense fallback={<RequestCard {...props} session={null} />}>
      <SessionRequest {...props} />
    </Suspense>
  )
}

// The public demo supplies an isolated API and needs no signed-in session.
const SessionRequest = lazy(async () => {
  const { useAuth } = await import("@clerk/nextjs")
  return {
    default: function SignedInRequest(props: Props) {
      const { sessionId, isLoaded } = useAuth()
      if (!isLoaded) return <RequestCard {...props} session={null} />
      if (!sessionId) return null
      return (
        <RequestCard
          key={JSON.stringify([sessionId, props.approvalId])}
          {...props}
          session={sessionId}
        />
      )
    },
  }
})

function RequestCard({
  approvalId,
  summary,
  toolkit,
  api,
  onResume,
  session,
}: Props & { session: string | null }) {
  const load = useCallback(
    () => (api ? Promise.resolve(api) : actions()),
    [api]
  )
  const [state, setState] = useState<State>("loading")
  const [emailDraft, setEmailDraft] = useState<EmailDraft>()
  const [detail, setDetail] = useState<Detail>({})
  const [pending, setPending] = useState<ApprovalDecision>()
  const [batch, setBatch] = useState<{ id: string | null; pending: number }>({
    id: null,
    pending: 0,
  })
  const [batchBusy, setBatchBusy] = useState<"approve" | "deny">()
  const [review, setReview] = useState<BatchItems>()
  const blocked = useBatchBlocked(batch.id)

  useEffect(() => {
    if (!session) return
    let current = true
    load()
      .then(({ getApproval }) => getApproval(approvalId))
      .then(
        (approval) => {
          if (!current) return
          setState(approval.state)
          setBatch({ id: approval.batchId, pending: approval.batchPending })
          setEmailDraft(approval.emailDraft)
          setDetail({
            kind: approval.kind,
            hostname: approval.hostname,
            action: approval.action,
            alwaysAllowed: approval.alwaysAllowed,
            // The action passes the screenshot through when the server has one
            preview: approval.preview,
            command: approval.command,
          })
        },
        () => current && setState("unavailable")
      )
    return () => {
      current = false
    }
  }, [approvalId, load, session])

  const read = api ? api.approvalBatchStatus : readStatus
  const poll =
    !!emailDraft && ["pending", "approved", "running"].includes(state)
  const beginChange = useApprovalBatchStatus({
    client: api ?? actions,
    session: session ?? "",
    id: approvalId,
    batchId: batch.id,
    enabled: poll || (!!batch.id && state === "pending"),
    poll,
    read,
    receive: async (status, current) => {
      if (!status) {
        setState("unavailable")
        return
      }
      if (status.batchPending !== batch.pending)
        setBatch({ id: batch.id, pending: status.batchPending })
      if (
        status.revision === (emailDraft?.revision ?? null) &&
        status.state === state
      )
        return
      // Never show a terminal label on the old body. Resolve both together.
      if (
        emailDraft &&
        status.revision === emailDraft.revision &&
        ["approved", "running"].includes(status.state)
      ) {
        setState(status.state)
        return
      }
      if (emailDraft || status.revision !== null) {
        const fresh = await (await load()).getApproval(approvalId)
        if (!current() || fresh.batchId !== batch.id) return
        if (
          emailDraft &&
          fresh.emailDraft &&
          fresh.emailDraft.revision < emailDraft.revision
        )
          return
        setEmailDraft(fresh.emailDraft)
        setState(fresh.state)
        setBatch({ id: fresh.batchId, pending: fresh.batchPending })
      } else setState(status.state)
    },
  })

  async function decideAll(
    decision: "approve" | "deny",
    confirmed?: BatchItems
  ) {
    if (!batch.id || batchBusy) return
    setBatchBusy(decision)
    let finish: (() => void) | undefined
    try {
      const api = await load()
      if (!api.decideApprovalBatch) return
      let items = confirmed
      if (decision === "approve") {
        if (!items) {
          items = await api.reviewApprovalBatch?.(batch.id)
          if (!items || items.length !== batch.pending) {
            finish = beginChange()
            toast.add({
              type: "error",
              title: "Requests changed. Review them again.",
            })
            return
          }
          if (items.some((item) => item.emailDraft)) {
            setReview(items)
            return
          }
        }
        if (batchBlocked(batch.id)) return
      }
      setReview(undefined)
      finish = beginChange()
      const result = await api.decideApprovalBatch(
        batch.id,
        decision,
        items?.map((item) => ({
          id: item.id,
          revision: item.emailDraft?.revision ?? null,
        }))
      )
      if (result.refresh) {
        toast.add({
          type: "error",
          title: "Requests changed. Review them again.",
          description: result.decided + " requests approved before the change.",
        })
        if (result.woke) onResume?.(result.inputSeq)
        return
      }
      if (result.woke) onResume?.(result.inputSeq)
      toast.add({
        type: "success",
        title:
          decision === "approve"
            ? `${result.decided} requests approved`
            : `${result.decided} requests declined`,
        ...(!result.woke && {
          description: "The bot didn't respond. Send it a message to continue.",
        }),
      })
    } catch {
      toast.add({
        type: "error",
        title: "Couldn't record your decision",
        description: "Something went wrong. Try again.",
      })
    } finally {
      finish?.()
      setBatchBusy(undefined)
    }
  }

  const batchBar =
    state === "pending" && batch.id && batch.pending > 1 ? (
      <div
        className="flex max-w-sm flex-wrap items-center gap-2 text-xs text-muted-foreground"
        aria-label="Requests from this reply"
      >
        <span className="mr-auto">
          {batch.pending} requests from this reply are waiting
        </span>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={blocked || !!batchBusy || !!pending}
          onClick={() => void decideAll("approve")}
        >
          {batchBusy === "approve" && <Spinner data-icon="inline-start" />}
          Approve all {batch.pending}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={!!batchBusy || !!pending}
          onClick={() => void decideAll("deny")}
        >
          {batchBusy === "deny" && <Spinner data-icon="inline-start" />}
          Decline all
        </Button>
        {blocked && (
          <p>Save edits to keep the email pending. Discard declines it.</p>
        )}
        {review && (
          <ApprovalBatchReview
            items={review}
            disabled={blocked || !!batchBusy}
            confirm={() => void decideAll("approve", review)}
            cancel={() => setReview(undefined)}
          />
        )}
      </div>
    ) : null

  async function decide(decision: ApprovalDecision) {
    if (pending) return
    const finish = beginChange()
    setPending(decision)
    try {
      const { decideApproval, getApproval } = await load()
      const result = await decideApproval(approvalId, decision)
      if (!result.ok) {
        toast.add({
          type: "error",
          title: "Couldn't record your decision",
          description: result.message,
        })
        setState((await getApproval(approvalId)).state)
        return
      }
      setState(result.state)
      if (result.woke) onResume?.(result.inputSeq)
      if (!result.woke)
        toast.add({
          type: "info",
          title: "Decision saved",
          description: "The bot didn't respond. Send it a message to continue.",
        })
    } catch {
      toast.add({
        type: "error",
        title: "Couldn't record your decision",
        description: "Something went wrong. Try again.",
      })
    } finally {
      finish?.()
      setPending(undefined)
    }
  }

  if (emailDraft)
    return (
      <div className="space-y-2">
        <EmailDraftCard
          draft={emailDraft}
          batchId={batch.id}
          state={state}
          onAction={async (input) => {
            const finish = beginChange()
            try {
              const result = await (
                await load()
              ).actOnEmailDraft(approvalId, input)
              if (!result.ok) throw new Error(result.message)
              setState(result.approval.state)
              setEmailDraft(result.approval.emailDraft)
              if (input.action !== "save" && result.woke)
                onResume?.(result.inputSeq)
              return { draft: result.approval.emailDraft, woke: result.woke }
            } finally {
              finish?.()
            }
          }}
        />
        {batchBar}
      </div>
    )

  const label = settled[state]
  const computer = detail.kind === "computer"
  const action = approvalActionLabel(detail.action)
  const previewSrc = computer ? approvalPreviewSrc(detail.preview) : undefined
  // A computer approval names the site; its toolkit is only "computer"
  const context = computer
    ? [action, detail.hostname].filter(Boolean).join(" · ")
    : toolkit === "computer"
      ? undefined
      : toolkit
  const Icon = computer ? MonitorIcon : ShieldCheckIcon
  return (
    <div className="space-y-2">
      <div
        className="max-w-sm space-y-3 rounded-xl bg-muted/40 p-3"
        aria-label="Approval request"
      >
        <div className="flex gap-2">
          <Icon
            aria-hidden="true"
            className="mt-0.5 size-4 shrink-0 text-muted-foreground"
          />
          <div className="min-w-0 space-y-1">
            <p className="text-sm font-medium break-words">{summary}</p>
            <p className="text-xs text-muted-foreground">
              {context
                ? `Needs your approval · ${context}`
                : "Needs your approval"}
            </p>
          </div>
        </div>
        {previewSrc && <ApprovalPreview src={previewSrc} alt={summary} />}
        {computer && detail.command && (
          <pre
            aria-label="Command to run"
            className="max-h-40 overflow-auto rounded-lg bg-background p-2 font-mono text-xs break-all whitespace-pre-wrap"
          >
            {detail.command}
          </pre>
        )}
        {state === "loading" ? (
          <p role="status" className="text-xs text-muted-foreground">
            Checking this request…
          </p>
        ) : label ? (
          <p role="status" className="text-xs text-muted-foreground">
            {label}
          </p>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              disabled={!!pending}
              onClick={() => void decide("approve")}
            >
              {pending === "approve" && <Spinner data-icon="inline-start" />}
              Approve
            </Button>
            {!computer && detail.alwaysAllowed !== false && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!!pending}
                onClick={() => void decide("always")}
              >
                {pending === "always" && <Spinner data-icon="inline-start" />}
                Always allow
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={!!pending}
              onClick={() => void decide("deny")}
            >
              {pending === "deny" && <Spinner data-icon="inline-start" />}
              Decline
            </Button>
          </div>
        )}
      </div>
      {batchBar}
    </div>
  )
}
