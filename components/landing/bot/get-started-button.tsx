"use client"

import Link from "next/link"
import { useRef } from "react"
import { AirplaneIcon, type AirplaneIconHandle } from "@/components/ui/airplane"
import { AppChoice } from "./app-choice"
import styles from "./bot-landing.module.css"

export function GetStartedButton({
  href,
  label = "Try Krafty free",
  offerApp = false,
}: {
  href: string
  label?: string
  offerApp?: boolean
}) {
  const airplane = useRef<AirplaneIconHandle>(null)

  const props = {
    href,
    className: styles.button,
    onMouseEnter: () => airplane.current?.startAnimation(),
    onMouseLeave: () => airplane.current?.stopAnimation(),
    onFocus: () => airplane.current?.startAnimation(),
    onBlur: () => airplane.current?.stopAnimation(),
    children: (
      <>
        <AirplaneIcon
          ref={airplane}
          size={17}
          className="inline-flex shrink-0"
          aria-hidden="true"
        />
        {label}
      </>
    ),
  }

  return offerApp ? (
    <AppChoice {...props} />
  ) : (
    <Link {...props} prefetch={false} />
  )
}
