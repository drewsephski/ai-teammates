"use client"

import { useState, useEffect } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Field, FieldLabel, FieldError } from "@/components/ui/field"
import { siteSchema, type SetupApp } from "@/lib/quick-setup"
import type { CatalogPage, CatalogQuery } from "@/services/quick-setup"
import { trackSetup } from "./events"

export type LoadApps = (query: CatalogQuery) => Promise<CatalogPage>

export function SiteInput({ onAdd }: { onAdd: (site: string) => void }) {
  const [value, setValue] = useState("")
  const [error, setError] = useState("")
  function add() {
    const site = siteSchema.safeParse(value)
    if (!site.success) {
      setError(site.error.issues[0].message)
      return
    }
    onAdd(site.data)
  }
  return (
    <Field data-invalid={!!error}>
      <FieldLabel htmlFor="quick-site">Site name or URL</FieldLabel>
      <div className="flex gap-2">
        <Input
          id="quick-site"
          autoFocus
          className="h-11"
          placeholder="example.com"
          value={value}
          maxLength={160}
          aria-invalid={!!error}
          onChange={(e) => {
            setValue(e.target.value)
            setError("")
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault()
              add()
            }
          }}
        />
        <Button type="button" className="h-11" onClick={add}>
          Add site
        </Button>
      </div>
      {error && <FieldError>{error}</FieldError>}
      <p className="text-sm text-muted-foreground">
        Your bot opens this site in the cloud computer’s browser. You sign in
        there yourself. This uses computer time and no app slot.
      </p>
    </Field>
  )
}

export function CatalogResults({
  search,
  load,
  choice,
}: {
  search: string
  load: LoadApps
  choice: (app: SetupApp) => React.ReactNode
}) {
  const [page, setPage] = useState<CatalogPage>()
  const [busy, setBusy] = useState(true)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let current = true
    const timer = setTimeout(
      () => {
        if (search) trackSetup("app_searched", { length: search.length })
        load({ search })
          .then((result) => {
            if (current) setPage(result)
          })
          .catch(() => {
            if (current) setFailed(true)
          })
          .finally(() => {
            if (current) setBusy(false)
          })
      },
      search ? 250 : 0
    )
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [search, load, attempt])
  async function more() {
    setBusy(true)
    setFailed(false)
    if (!page) {
      setAttempt((value) => value + 1)
      return
    }
    try {
      const result = await load({ search, cursor: page.cursor })
      const apps = new Map(
        [...page.apps, ...result.apps].map((app) => [app.slug, app])
      )
      setPage({ apps: [...apps.values()], cursor: result.cursor })
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }
  const groups = new Map<string, SetupApp[]>()
  for (const app of page?.apps ?? []) {
    const category = app.category || "Other apps"
    const list = groups.get(category) ?? []
    list.push(app)
    groups.set(category, list)
  }
  return (
    <div className="space-y-4">
      {Array.from(groups, ([name, apps]) => (
        <section key={name}>
          <h3 className="mb-2 text-sm font-medium text-muted-foreground">
            {name}
          </h3>
          <div className="grid gap-2 sm:grid-cols-2">{apps.map(choice)}</div>
        </section>
      ))}
      {busy ? (
        <p role="status">Loading apps…</p>
      ) : failed ? (
        <p role="alert">
          Couldn’t load apps.{" "}
          <Button
            type="button"
            variant="outline"
            className="h-11"
            onClick={more}
          >
            Try again
          </Button>
        </p>
      ) : page?.cursor ? (
        <Button
          type="button"
          className="h-11 w-full"
          variant="outline"
          onClick={more}
        >
          Load more apps
        </Button>
      ) : (
        !groups.size && (
          <p role="status">No apps found. Try another name or add a site.</p>
        )
      )}
    </div>
  )
}
