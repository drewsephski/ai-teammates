"use client"

import { QRCodeSVG } from "qrcode.react"

import { appDownloadUrl } from "@/lib/app-download"

// Phone cameras need dark modules on a light field, so the code keeps black on
// white in both themes.
export function AppDownloadQr({
  size = 168,
  className,
  value = appDownloadUrl,
  title = "QR code that opens the Krafty download page",
}: {
  size?: number
  className?: string
  value?: string
  title?: string
}) {
  return (
    <QRCodeSVG
      value={value}
      size={size}
      marginSize={2}
      bgColor="#ffffff"
      fgColor="#0a0a0a"
      title={title}
      className={className}
    />
  )
}
