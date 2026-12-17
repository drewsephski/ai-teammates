"use client"

import { useEffect, useId, useState } from "react"
import Link from "next/link"
import { LayoutGroup, motion, useReducedMotion } from "motion/react"
import {
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  LaptopIcon,
  SmartphoneIcon,
} from "lucide-react"

import { useMacWaitlistSignup } from "@/components/app-waitlist"
import { AppDownloadQr } from "@/components/app-download-qr"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { SidebarMenuButton } from "@/components/ui/sidebar"
import { Spinner } from "@/components/ui/spinner"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { toast } from "@/components/ui/toast"
import { cn } from "cn"
import {
  androidDownloadPath,
  appDownloadUrl,
  detectMobilePlatform,
  iosAppStoreUrl,
  type MobilePlatform,
} from "@/lib/app-download"

// Every panel stays mounted in one grid cell, so the dialog is as tall as the
// tallest panel and never changes height when the tab changes. Inactive panels
// are inert and invisible; the incoming one fades and slides in from the side
// of the tab that was picked.
const stackedPanel = {
  keepMounted: true,
  // Base UI sets `hidden` on inactive panels; keep them in the layout instead.
  hidden: false,
  className: cn(
    "col-start-1 row-start-1 flex flex-col justify-center pt-2",
    "transition-[opacity,translate] duration-200 ease-out",
    "data-ending-style:opacity-0 data-starting-style:opacity-0",
    "data-[activation-direction=right]:data-starting-style:translate-x-3",
    "data-[activation-direction=left]:data-starting-style:-translate-x-3",
    "data-[activation-direction=right]:data-ending-style:-translate-x-3",
    "data-[activation-direction=left]:data-ending-style:translate-x-3",
    "data-hidden:invisible data-hidden:opacity-0"
  ),
}

const platformTabs = [
  { value: "ios", label: "iPhone" },
  { value: "android", label: "Android" },
  { value: "mac", label: "Mac" },
] as const

export function AppDownloadDialog({
  androidAvailable,
}: {
  androidAvailable: boolean
}) {
  return (
    <Dialog>
      <DialogTrigger
        render={
          <SidebarMenuButton
            tooltip="Get the app"
            className="h-10 rounded-xl"
          />
        }
      >
        <SmartphoneIcon />
        <span>Get the app</span>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Get the app</DialogTitle>
          <DialogDescription>
            Chat with your bots and review their work on your favorite devices.
          </DialogDescription>
        </DialogHeader>
        <AppDownloadChooser androidAvailable={androidAvailable} />
      </DialogContent>
    </Dialog>
  )
}

function AppDownloadChooser({
  androidAvailable,
}: {
  androidAvailable: boolean
}) {
  // Mounted only while the dialog is open, so navigator is always defined.
  const [device] = useState(() => detectMobilePlatform(navigator.userAgent))
  const [platform, setPlatform] = useState<MobilePlatform | "mac">(
    device ?? "ios"
  )
  const indicatorId = useId()
  const reduceMotion = useReducedMotion()

  return (
    <Tabs
      value={platform}
      onValueChange={(value) => setPlatform(value as MobilePlatform | "mac")}
    >
      <TabsList className="w-full" aria-label="Your device">
        {/* One pill slides between tabs instead of each tab painting its own
            active background. */}
        <LayoutGroup id={indicatorId}>
          {platformTabs.map(({ value, label }) => (
            <TabsTrigger
              key={value}
              value={value}
              className="data-active:bg-transparent data-active:shadow-none dark:data-active:border-transparent dark:data-active:bg-transparent"
            >
              {platform === value && (
                <motion.span
                  layoutId="indicator"
                  aria-hidden="true"
                  className="absolute -inset-px rounded-md bg-background shadow-sm dark:border dark:border-input dark:bg-input/30"
                  transition={
                    reduceMotion
                      ? { duration: 0 }
                      : { type: "spring", bounce: 0.15, duration: 0.35 }
                  }
                />
              )}
              <span className="relative">{label}</span>
            </TabsTrigger>
          ))}
        </LayoutGroup>
      </TabsList>
      <div className="grid">
        <TabsContent value="android" {...stackedPanel}>
          {!androidAvailable ? (
            <p className="text-muted-foreground">
              The Android app is coming soon.
            </p>
          ) : device === "android" ? (
            <div className="flex flex-col gap-3">
              <a
                href={androidDownloadPath}
                className={buttonVariants({ className: "w-full" })}
              >
                <DownloadIcon data-icon="inline-start" />
                Download for Android
              </a>
              <p className="text-muted-foreground">
                Open the file when it finishes downloading. If Android asks,
                allow your browser to install apps, then sign in to Krafty.
              </p>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-4 text-center">
              <AppDownloadQr className="rounded-xl" />
              <p className="text-muted-foreground">
                Scan the code with your Android phone&apos;s camera to open the
                download page, or copy the link and send it to your phone.
              </p>
              <CopyDownloadLink />
            </div>
          )}
        </TabsContent>
        <TabsContent value="ios" {...stackedPanel}>
          {device === "ios" ? (
            <div className="flex flex-col gap-3">
              <a
                href={iosAppStoreUrl}
                className={buttonVariants({ className: "w-full" })}
              >
                <DownloadIcon data-icon="inline-start" />
                Download on the App Store
              </a>
              <p className="text-muted-foreground">
                Sign in with this account to see your bots and chats.
              </p>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-4 text-center">
              <AppDownloadQr
                className="rounded-xl"
                value={iosAppStoreUrl}
                title="QR code that opens Krafty on the App Store"
              />
              <p className="text-muted-foreground">
                Scan the code with your iPhone&apos;s camera to open Krafty on
                the App Store, then sign in with this account.
              </p>
              <a
                href={iosAppStoreUrl}
                target="_blank"
                rel="noreferrer"
                className={buttonVariants({ variant: "outline" })}
              >
                Open the App Store listing
              </a>
            </div>
          )}
          <p className="pt-3 text-center text-muted-foreground">
            Available on the US App Store.
          </p>
        </TabsContent>
        <TabsContent value="mac" {...stackedPanel}>
          <MacWaitlist />
        </TabsContent>
      </div>
    </Tabs>
  )
}

function MacWaitlist() {
  const id = useId()
  const { pending, error, joined, submit } = useMacWaitlistSignup()

  return (
    <div className="flex flex-col items-center gap-4 text-center">
      <div className="flex size-12 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
        {joined ? (
          <CheckIcon aria-hidden="true" />
        ) : (
          <LaptopIcon aria-hidden="true" />
        )}
      </div>
      {joined ? (
        <div role="status" className="flex flex-col gap-1">
          <p className="font-medium text-foreground">You’re on the list</p>
          <p className="text-muted-foreground">
            We’ll email you when Krafty for Mac is ready.
          </p>
        </div>
      ) : (
        <>
          <div className="flex flex-col gap-1">
            <p className="font-medium text-foreground">
              Krafty for Mac is coming soon
            </p>
            <p className="text-muted-foreground">
              Get an email when it’s ready. Until then, Krafty works in your
              browser.
            </p>
          </div>
          <form onSubmit={submit} className="flex w-full flex-col gap-2">
            <label htmlFor={`${id}-email`} className="sr-only">
              Email address
            </label>
            <div className="flex gap-2">
              <Input
                id={`${id}-email`}
                name="email"
                type="email"
                autoComplete="email"
                placeholder="you@example.com"
                required
                maxLength={254}
                disabled={pending}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? `${id}-error` : undefined}
              />
              <Button type="submit" disabled={pending} className="shrink-0">
                {pending && <Spinner data-icon="inline-start" />}
                Notify me
              </Button>
            </div>
            <div className="sr-only" aria-hidden="true">
              <label htmlFor={`${id}-website`}>Leave this empty</label>
              <input
                id={`${id}-website`}
                name="website"
                tabIndex={-1}
                autoComplete="off"
              />
            </div>
            {error && (
              <p
                id={`${id}-error`}
                role="alert"
                className="text-left text-destructive"
              >
                {error}
              </p>
            )}
          </form>
          <p className="text-xs text-muted-foreground">
            Mac launch updates only.{" "}
            <Link
              href="/privacy"
              className="underline underline-offset-3 hover:text-foreground"
            >
              Privacy policy
            </Link>
          </p>
        </>
      )}
    </div>
  )
}

function CopyDownloadLink() {
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1500)
    return () => clearTimeout(timer)
  }, [copied])

  return (
    <Button
      type="button"
      variant="outline"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(appDownloadUrl)
          setCopied(true)
        } catch {
          toast.add({
            type: "error",
            title: "Couldn't copy the link",
            description: `Open ${appDownloadUrl} on your phone instead.`,
          })
        }
      }}
    >
      {copied ? (
        <CheckIcon data-icon="inline-start" />
      ) : (
        <CopyIcon data-icon="inline-start" />
      )}
      {copied ? "Link copied" : "Copy link"}
    </Button>
  )
}
