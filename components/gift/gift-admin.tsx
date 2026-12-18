"use client"

import { useRef, useState } from "react"
import { CopyIcon, DownloadIcon, QrCodeIcon } from "lucide-react"
import { QRCodeCanvas } from "qrcode.react"

import { createGift, revokeGift } from "@/actions/gifts"
import { GiftAdminForm } from "@/components/gift/gift-admin-form"
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import type { AdminGift, giftRoleOptions } from "@/services/gifts"

const giftDate = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeZone: "UTC",
})

const statusLabels = {
  available: "Ready to claim",
  claimed: "Claimed",
  expired: "Expired",
  revoked: "Revoked",
}

export function GiftAdmin({
  gifts,
  roles,
}: {
  gifts: AdminGift[]
  roles: ReturnType<typeof giftRoleOptions>
}) {
  const [shared, setShared] = useState<AdminGift | null>(null)
  const [revoking, setRevoking] = useState<AdminGift | null>(null)

  return (
    <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
      <GiftAdminForm
        roles={roles}
        createGift={createGift}
        onCreated={setShared}
      />
      <section aria-labelledby="gift-history-title" className="min-w-0">
        <h2 id="gift-history-title" className="px-1 text-xl font-semibold">
          Gift history
        </h2>
        {gifts.length === 0 ? (
          <p className="mt-4 rounded-2xl border border-dashed p-6 text-sm text-muted-foreground">
            Your gifts and their claim status will appear here.
          </p>
        ) : (
          <ul className="mt-4 divide-y overflow-hidden rounded-2xl border bg-card">
            {gifts.map((gift) => {
              const ready = gift.status === "available"
              const label =
                gift.status === "claimed" && !gift.active
                  ? "Pro access ended"
                  : statusLabels[gift.status]
              return (
                <li key={gift.id} className="space-y-3 p-4 sm:p-5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="font-semibold wrap-anywhere">
                        {gift.recipientName}
                      </h3>
                      <p className="text-sm wrap-anywhere text-muted-foreground">
                        {gift.recipientEmail || "Anyone with the link"}
                      </p>
                    </div>
                    <Badge variant={ready ? "secondary" : "outline"}>
                      {label}
                    </Badge>
                  </div>
                  <div className="space-y-1 text-sm wrap-anywhere text-muted-foreground">
                    <p>
                      {gift.months} {gift.months === 1 ? "month" : "months"} of
                      Pro · From {gift.senderName}
                    </p>
                    <p>
                      ${gift.aiAllowance / 1_000_000} AI ·{" "}
                      {gift.sandboxAllowance / 3600} computer hours per month
                    </p>
                    {gift.bots.length > 0 && <p>{gift.bots.join(" · ")}</p>}
                    {ready && (
                      <p>
                        Claim by{" "}
                        <time dateTime={gift.expiresAt.toISOString()}>
                          {giftDate.format(gift.expiresAt)}
                        </time>{" "}
                        UTC
                      </p>
                    )}
                    {gift.status === "claimed" && gift.endsAt && (
                      <p>
                        Pro {gift.active ? "ends" : "ended"}{" "}
                        <time dateTime={gift.endsAt.toISOString()}>
                          {giftDate.format(gift.endsAt)}
                        </time>{" "}
                        UTC
                      </p>
                    )}
                  </div>
                  {(ready || gift.active) && (
                    <div className="flex flex-wrap gap-2">
                      {ready && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setShared(gift)}
                          aria-label={`Link and QR code for ${gift.recipientName}`}
                        >
                          <QrCodeIcon aria-hidden="true" /> Link and QR code
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => setRevoking(gift)}
                        aria-label={`Revoke gift for ${gift.recipientName}`}
                      >
                        Revoke
                      </Button>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </section>
      {shared && <GiftSharing gift={shared} onClose={() => setShared(null)} />}
      {revoking && (
        <GiftRevocation gift={revoking} onClose={() => setRevoking(null)} />
      )}
    </div>
  )
}

function GiftSharing({
  gift,
  onClose,
}: {
  gift: AdminGift
  onClose: () => void
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const link = useRef<HTMLInputElement>(null)
  const [status, setStatus] = useState("")

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(gift.link)
      setStatus("Link copied.")
    } catch {
      link.current?.select()
      setStatus("Copy the selected link.")
    }
  }

  function downloadQr() {
    if (!canvas.current) return
    const download = document.createElement("a")
    download.href = canvas.current.toDataURL("image/png")
    download.download = `krafty-${gift.id}-qr.png`
    download.click()
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90svh] overflow-y-auto wrap-anywhere">
        <DialogHeader>
          <DialogTitle>Gift for {gift.recipientName}</DialogTitle>
          <DialogDescription>
            Write this link to the NFC tag or print the QR code on the card.
          </DialogDescription>
        </DialogHeader>
        <QRCodeCanvas
          ref={canvas}
          value={gift.link}
          size={768}
          marginSize={4}
          level="M"
          aria-label={`Gift QR code for ${gift.recipientName}`}
          style={{ width: 160, height: 160 }}
          className="mx-auto block rounded-lg"
        />
        <div className="grid gap-2">
          <Label htmlFor="gift-link">NFC and QR link</Label>
          <Input id="gift-link" ref={link} value={gift.link} readOnly />
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          <Button type="button" variant="outline" onClick={copyLink}>
            <CopyIcon aria-hidden="true" /> Copy link
          </Button>
          <Button type="button" onClick={downloadQr}>
            <DownloadIcon aria-hidden="true" /> Download PNG
          </Button>
        </div>
        {status && (
          <p role="status" className="text-sm text-muted-foreground">
            {status}
          </p>
        )}
      </DialogContent>
    </Dialog>
  )
}

function GiftRevocation({
  gift,
  onClose,
}: {
  gift: AdminGift
  onClose: () => void
}) {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState("")

  async function revoke() {
    if (pending) return
    setError("")
    setPending(true)
    try {
      await revokeGift(gift.id)
      onClose()
    } catch {
      setError(
        "Couldn't revoke the gift. Refresh the page and check its status."
      )
    } finally {
      setPending(false)
    }
  }

  return (
    <AlertDialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            Revoke the gift for {gift.recipientName}?
          </AlertDialogTitle>
          <AlertDialogDescription>
            {gift.active
              ? "Their gifted Pro access will end."
              : "The claim link and QR code will stop working."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <Button
            type="button"
            variant="destructive"
            disabled={pending}
            onClick={revoke}
          >
            {pending ? "Revoking…" : "Revoke gift"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
