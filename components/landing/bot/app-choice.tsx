"use client"

import type { ComponentProps } from "react"
import Image from "next/image"
import Link from "next/link"
import { ArrowRightIcon, ArrowUpRightIcon } from "lucide-react"
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { iosAppStoreUrl } from "@/lib/app-download"
import styles from "./app-choice.module.css"

export function AppChoice({
  href,
  ...trigger
}: ComponentProps<"button"> & { href: string }) {
  return (
    <Dialog>
      <DialogTrigger {...trigger} type="button" />
      <DialogContent className={styles.dialog}>
        <DialogTitle>Open Krafty</DialogTitle>
        <div className={styles.options}>
          <Link href={href} prefetch={false}>
            <Image
              src="/apple-icon.png"
              alt=""
              width={36}
              height={36}
              unoptimized
            />
            Continue on Web
            <ArrowRightIcon size={18} aria-hidden />
          </Link>
          <a href={iosAppStoreUrl}>
            <Image
              src="/landing/bot/apps/appstore.svg"
              alt=""
              width={36}
              height={36}
              unoptimized
            />
            Download on App Store
            <ArrowUpRightIcon size={18} aria-hidden />
          </a>
        </div>
      </DialogContent>
    </Dialog>
  )
}
