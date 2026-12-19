"use client"

import { useEffect, useRef, useState } from "react"
import { CheckIcon, GlobeIcon, Grid2X2Icon, XIcon } from "lucide-react"
import { ConnectorLogo } from "@/components/connector-logo"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogClose,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { CatalogResults, SiteInput, type LoadApps } from "./catalog"
import { planLimits } from "@/lib/billing-policy"
import {
  appSlots,
  canSelect,
  suggestedSlugs,
  type SetupAnswers,
  type SetupApp,
  type SetupContext,
} from "@/lib/quick-setup"
import { trackSetup } from "./events"

function AppChoice({
  app,
  selected,
  onClick,
}: {
  app: SetupApp
  selected: boolean
  onClick: () => void
}) {
  return (
    <Button
      type="button"
      variant="outline"
      aria-label={app.name}
      aria-pressed={selected}
      onClick={onClick}
      className="h-auto min-h-14 min-w-0 justify-start gap-3 rounded-xl px-3 py-2 text-left aria-pressed:border-primary/60 aria-pressed:bg-muted"
    >
      <ConnectorLogo app={app} className="size-7 shrink-0" />
      <span className="min-w-0 flex-1 truncate">{app.name}</span>
      {selected && <CheckIcon aria-hidden />}
    </Button>
  )
}

export function SetupApps({
  context,
  answers,
  change,
  load,
}: {
  context: SetupContext
  answers: SetupAnswers
  change: (next: SetupAnswers) => void
  load: LoadApps
}) {
  const { apps, sites, job, custom } = answers
  const [suggested, setSuggested] = useState<SetupApp[]>()
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState("")
  const [site, setSite] = useState(false)
  const [blocked, setBlocked] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    let current = true
    load({ slugs: suggestedSlugs(job, custom) })
      .then((result) => {
        if (current) setSuggested(result.apps)
      })
      .catch(() => {
        if (current) setSuggested([])
      })
    return () => {
      current = false
    }
  }, [job, custom, load])
  const limit = planLimits[context.tier].apps
  const count = appSlots(context, apps).size
  const summary = (
    <div role="status" className="text-sm text-muted-foreground">
      {Number.isFinite(limit)
        ? `${count} of ${limit} app slots used`
        : `${count} ${count === 1 ? "app" : "apps"} · Unlimited connections`}
      {count >= limit && (
        <span>
          {" "}
          · {blocked ? "App limit reached. " : ""}You can still finish or{" "}
          <a
            className="inline-flex min-h-11 items-center underline"
            href="/pricing"
            target="_blank"
            rel="noopener"
          >
            upgrade to Pro
          </a>
          .
        </span>
      )}
    </div>
  )
  function choice(app: SetupApp, source: "suggested" | "catalog") {
    const selected = apps.some((a) => a.slug === app.slug)
    return (
      <AppChoice
        key={app.slug}
        app={app}
        selected={selected}
        onClick={() => {
          if (!selected && !canSelect(context, apps, app)) {
            setBlocked(true)
            return
          }
          setBlocked(false)
          if (!selected) trackSetup("app_selected", { source, app: app.slug })
          change({
            ...answers,
            apps: selected
              ? apps.filter((a) => a.slug !== app.slug)
              : [...apps, app],
          })
        }}
      />
    )
  }
  const shown = new Map((suggested ?? []).map((app) => [app.slug, app]))
  for (const app of apps) if (!shown.has(app.slug)) shown.set(app.slug, app)
  return (
    <div className="space-y-3">
      <p className="text-muted-foreground">
        Pick any that apply. You can connect them later.
      </p>
      {summary}
      {!suggested && <p role="status">Loading suggestions…</p>}
      {suggested?.length === 0 && (
        <p role="status">Suggestions unavailable. Browse apps or add a site.</p>
      )}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {[...shown.values()].map((app) => choice(app, "suggested"))}
        {sites.map((s) => (
          <Button
            key={s}
            type="button"
            variant="outline"
            className="h-14 min-w-0 justify-start rounded-xl"
            aria-label={`Remove ${s}`}
            onClick={() =>
              change({ ...answers, sites: sites.filter((item) => item !== s) })
            }
          >
            <GlobeIcon />
            <span className="flex-1 truncate text-left">{s}</span>
            <XIcon />
          </Button>
        ))}
      </div>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next)
          if (next) {
            setSearch("")
            setSite(false)
            trackSetup("app_catalog_opened")
          }
        }}
      >
        <DialogTrigger
          render={
            <Button type="button" variant="outline" className="h-12 w-full" />
          }
        >
          <Grid2X2Icon />
          Browse all apps
        </DialogTrigger>
        <DialogContent
          initialFocus={input}
          showCloseButton={false}
          scrollable={false}
          className="top-auto bottom-0 flex h-[94dvh] max-h-[94dvh] max-w-full translate-y-0 flex-col gap-3 overflow-hidden rounded-b-none p-5 sm:top-1/2 sm:bottom-auto sm:h-auto sm:max-h-[85dvh] sm:max-w-xl sm:-translate-y-1/2 sm:rounded-b-3xl sm:p-6"
        >
          <div className="flex items-center justify-between">
            <DialogTitle>Browse all apps</DialogTitle>
            <DialogClose
              render={
                <Button type="button" variant="secondary" className="h-11" />
              }
            >
              Done
            </DialogClose>
          </div>
          <DialogDescription className="sr-only">
            Select apps or add a site to use in the browser.
          </DialogDescription>
          <Input
            ref={input}
            type="search"
            aria-label="Search all apps"
            placeholder="Search all apps"
            maxLength={100}
            className="h-11 shrink-0"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value)
              setSite(false)
            }}
          />
          {summary}
          <div className="min-h-0 space-y-4 overflow-y-auto overscroll-contain px-1 pb-3">
            {site ? (
              <SiteInput
                onAdd={(value) => {
                  if (!sites.includes(value)) {
                    change({ ...answers, sites: [...sites, value] })
                    trackSetup("app_selected", { source: "custom site" })
                  }
                  setOpen(false)
                }}
              />
            ) : (
              <Button
                type="button"
                variant="ghost"
                className="h-11 w-full justify-start"
                onClick={() => setSite(true)}
              >
                <GlobeIcon />
                Use another site
              </Button>
            )}
            <CatalogResults
              key={search.trim()}
              search={search.trim()}
              load={load}
              choice={(app) => choice(app, "catalog")}
            />
          </div>
        </DialogContent>
      </Dialog>
      {context.unavailable && (
        <p role="status">
          Couldn’t check connections. You can finish now and connect later.
        </p>
      )}
    </div>
  )
}
