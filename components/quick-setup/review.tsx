"use client"

import { Controller, type UseFormReturn } from "react-hook-form"
import { GlobeIcon, CheckIcon } from "lucide-react"
import { ConnectorLogo } from "@/components/connector-logo"
import { Button } from "@/components/ui/button"
import {
  Field,
  FieldLabel,
  FieldError,
  FieldGroup,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { describeSchedule } from "@/lib/routine-policy"
import {
  jobs,
  setupSchedule,
  type SetupAnswers,
  type SetupContext,
} from "@/lib/quick-setup"
import type { ReviewedBot } from "@/lib/quick-setup-input"

export function Review({
  form,
  answers,
  context,
  timezone,
  enabled,
  setEnabled,
  connect,
  toggle,
  editApps,
}: {
  form: UseFormReturn<ReviewedBot>
  answers: SetupAnswers
  context: SetupContext
  timezone: string
  enabled: boolean
  setEnabled: (enabled: boolean) => void
  connect: string[]
  toggle: (slug: string) => void
  editApps: () => void
}) {
  const schedule = setupSchedule(answers.frequency)
  const labels = { name: "Name", job: "Job", instructions: "Instructions" }
  return (
    <FieldGroup className="gap-4">
      <div className="grid gap-3 sm:grid-cols-2">
        {(["name", "job", "instructions"] as const).map((name) => (
          <Controller
            key={name}
            control={form.control}
            name={name}
            render={({ field, fieldState }) => (
              <Field
                className={name === "instructions" ? "sm:col-span-2" : ""}
                data-invalid={fieldState.invalid}
              >
                <FieldLabel htmlFor={field.name}>{labels[name]}</FieldLabel>
                {name === "instructions" ? (
                  <Textarea
                    {...field}
                    id={field.name}
                    className="[field-sizing:fixed] h-36"
                    maxLength={4000}
                    aria-invalid={fieldState.invalid}
                  />
                ) : (
                  <Input
                    {...field}
                    id={field.name}
                    className="h-11"
                    maxLength={name === "name" ? 50 : 100}
                    aria-invalid={fieldState.invalid}
                  />
                )}
                {fieldState.invalid && (
                  <FieldError errors={[fieldState.error]} />
                )}
              </Field>
            )}
          />
        ))}
      </div>
      <section>
        <div className="flex items-center justify-between">
          <h3 className="font-medium">Apps and sites</h3>
          <Button
            type="button"
            className="h-11"
            variant="ghost"
            onClick={editApps}
          >
            Edit apps
          </Button>
        </div>
        {!answers.apps.length && !answers.sites.length && (
          <p className="text-muted-foreground">
            Your bot will ask if it needs access.
          </p>
        )}
        {answers.apps.map((app) => {
          const queued = connect.includes(app.slug)
          return (
            <div
              key={app.slug}
              className="flex min-h-14 flex-wrap items-center gap-2 border-t py-1"
            >
              <ConnectorLogo app={app} className="size-6" />
              <span className="min-w-0 flex-1">
                <span className="block truncate">{app.name}</span>
                {!app.noAuth && !context.active.includes(app.slug) && (
                  <span className="text-xs text-muted-foreground">
                    {queued ? "Sign in before chat" : "Connect in chat"}
                  </span>
                )}
              </span>
              {app.noAuth ? (
                "No sign-in needed"
              ) : context.active.includes(app.slug) ? (
                <span className="flex items-center gap-1">
                  <CheckIcon className="size-4" />
                  Connected
                </span>
              ) : (
                <Button
                  type="button"
                  className="h-11"
                  variant="outline"
                  aria-pressed={queued}
                  aria-label={`${queued ? "Connect later" : "Connect"} ${app.name}`}
                  onClick={() => toggle(app.slug)}
                >
                  {queued ? "Connect later" : "Connect"}
                </Button>
              )}
            </div>
          )
        })}
        {answers.sites.map((site) => (
          <div key={site} className="flex min-h-11 items-center gap-2 border-t">
            <GlobeIcon aria-hidden className="size-5" />
            <span className="min-w-0 flex-1 truncate">{site}</span>Browser
          </div>
        ))}
        {answers.apps.some(
          (app) => !app.noAuth && !context.active.includes(app.slug)
        ) && (
          <p className="text-sm text-muted-foreground">
            Your bot will show a sign-in card in chat. Choose Connect to sign in
            before the chat opens.
          </p>
        )}
      </section>
      {schedule && (
        <Field orientation="horizontal" className="rounded-xl bg-muted px-4">
          <FieldLabel
            htmlFor="quick-routine"
            className="min-h-14 min-w-0 flex-1 py-2 leading-normal wrap-anywhere"
          >
            <span>
              {answers.job === "custom" ? answers.custom : jobs[answers.job]}
              <span className="block font-normal text-muted-foreground">
                {describeSchedule(schedule, timezone)} · {timezone}
              </span>
            </span>
          </FieldLabel>
          <Switch
            className="after:-inset-y-3.5"
            id="quick-routine"
            aria-label="Schedule routine"
            checked={enabled}
            onCheckedChange={setEnabled}
          />
        </Field>
      )}
      <p className="text-sm text-muted-foreground">
        This creates one bot{schedule && enabled ? " and one routine" : ""} and
        starts a task in chat. Your usual approval rules apply.
      </p>
    </FieldGroup>
  )
}
