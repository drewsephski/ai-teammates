"use client"

import { useState, type FormEvent, type ReactNode } from "react"
import { PlusIcon, XIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Textarea } from "@/components/ui/textarea"
import { giftCreateSchema, type GiftCreateInput } from "@/db/schema"
import { GiftRoutineFields } from "./gift-routine-fields"
import {
  giftDefaults,
  GIFT_MAX_AI_DOLLARS,
  GIFT_MAX_BOTS,
  GIFT_MAX_COMPUTER_HOURS,
  GIFT_MAX_LINK_DAYS,
  GIFT_MAX_MONTHS,
  type GiftBotInput,
} from "@/lib/gift-policy"
import type { AdminGift, giftRoleOptions } from "@/services/gifts"

type Roles = ReturnType<typeof giftRoleOptions>
type DraftBot = GiftBotInput & { key: number }

export function GiftAdminForm({
  roles,
  createGift,
  onCreated,
}: {
  roles: Roles
  createGift: (input: GiftCreateInput) => Promise<AdminGift>
  onCreated: (gift: AdminGift) => void
}) {
  const [bots, setBots] = useState<DraftBot[]>([])
  const [draft, setDraft] = useState<GiftCreateInput>()
  const [formKey, setFormKey] = useState(0)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState("")

  function loadDraft(input?: GiftCreateInput) {
    setDraft(input)
    setBots(input?.bots.map((bot, key) => ({ ...bot, key })) ?? [])
    // Remount the uncontrolled fields, including after importing the same file twice.
    setFormKey((key) => key + 1)
    setError("")
  }

  async function importDraft(file: File) {
    setPending(true)
    try {
      if (file.size > 128 * 1024) throw new Error("Oversized draft")
      const parsed = giftCreateSchema.safeParse(JSON.parse(await file.text()))
      if (!parsed.success) return setError(parsed.error.issues[0].message)
      if (
        parsed.data.bots.some(
          (bot) => bot.roleId && !roles.some((role) => role.id === bot.roleId)
        )
      )
        return setError("This draft contains an unknown starting role.")
      loadDraft(parsed.data)
    } catch {
      setError("Choose a valid JSON gift draft under 128 KB.")
    } finally {
      setPending(false)
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    const form = event.currentTarget
    const data = new FormData(form)
    const parsed = giftCreateSchema.safeParse({
      recipientName: data.get("recipientName"),
      recipientEmail: data.get("recipientEmail"),
      senderName: data.get("senderName"),
      message: data.get("message"),
      months: Number(data.get("months")),
      aiDollars: Number(data.get("aiDollars")),
      computerHours: Number(data.get("computerHours")),
      linkDays: Number(data.get("linkDays")),
      bots: bots.map(({ roleId, name, job, note, routine }) => ({
        roleId,
        name,
        job,
        note,
        routine,
      })),
    })
    if (!parsed.success) {
      setError(parsed.error.issues[0].message)
      return
    }

    setError("")
    setPending(true)
    try {
      const gift = await createGift(parsed.data)
      loadDraft()
      onCreated(gift)
    } catch {
      setError(
        "Couldn't confirm that the gift was created. Check the gift history before trying again."
      )
    } finally {
      setPending(false)
    }
  }

  function editBot(key: number, changes: Partial<GiftBotInput>) {
    setBots((current) =>
      current.map((bot) => (bot.key === key ? { ...bot, ...changes } : bot))
    )
  }

  return (
    <section
      aria-labelledby="create-gift-title"
      className="min-w-0 rounded-2xl border bg-card p-5 sm:p-7"
    >
      <h2 id="create-gift-title" className="text-xl font-semibold">
        Create a gift
      </h2>
      <label className="mt-4 grid gap-2 text-sm font-medium">
        Import a draft (optional)
        <Input
          type="file"
          accept=".json,application/json"
          disabled={pending}
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ""
            if (file) void importDraft(file)
          }}
        />
        <span className="text-xs font-normal text-muted-foreground">
          A JSON file replaces the fields below. Review it before creating the
          gift.
        </span>
      </label>
      <form key={formKey} onSubmit={handleSubmit} className="mt-6">
        <fieldset disabled={pending} className="min-w-0 space-y-6">
          <div className="grid gap-4 sm:grid-cols-2">
            <GiftField id="recipientName" label="Recipient name">
              <Input
                id="recipientName"
                name="recipientName"
                defaultValue={draft?.recipientName}
                required
                maxLength={60}
              />
            </GiftField>
            <GiftField id="senderName" label="From">
              <Input
                id="senderName"
                name="senderName"
                defaultValue={draft?.senderName}
                required
                maxLength={60}
              />
            </GiftField>
            <div className="sm:col-span-2">
              <GiftField id="recipientEmail" label="Recipient email (optional)">
                <Input
                  id="recipientEmail"
                  name="recipientEmail"
                  defaultValue={draft?.recipientEmail ?? ""}
                  type="email"
                  maxLength={254}
                  aria-describedby="recipient-email-help"
                />
                <p
                  id="recipient-email-help"
                  className="text-sm text-muted-foreground"
                >
                  Restricts claiming to an account with this verified email.
                  Leave blank to let anyone with the link claim it. Apple’s Hide
                  My Email may use a private relay address.
                </p>
              </GiftField>
            </div>
            <div className="sm:col-span-2">
              <GiftField id="message" label="Personal message">
                <Textarea
                  id="message"
                  name="message"
                  defaultValue={draft?.message}
                  required
                  maxLength={600}
                  rows={4}
                />
              </GiftField>
            </div>
          </div>
          <fieldset className="min-w-0 border-t pt-4">
            <legend className="float-left mb-3 w-full pt-4 text-sm font-semibold">
              Pro access and claim window
            </legend>
            <div className="clear-both grid grid-cols-2 gap-4">
              <GiftField id="months" label="Months of Pro">
                <Input
                  id="months"
                  name="months"
                  type="number"
                  required
                  min={1}
                  max={GIFT_MAX_MONTHS}
                  defaultValue={draft?.months ?? giftDefaults.months}
                />
              </GiftField>
              <GiftField id="linkDays" label="Link valid for (days)">
                <Input
                  id="linkDays"
                  name="linkDays"
                  type="number"
                  required
                  min={1}
                  max={GIFT_MAX_LINK_DAYS}
                  defaultValue={draft?.linkDays ?? giftDefaults.linkDays}
                />
              </GiftField>
              <GiftField id="aiDollars" label="Monthly AI allowance ($)">
                <Input
                  id="aiDollars"
                  name="aiDollars"
                  type="number"
                  required
                  min={1}
                  max={GIFT_MAX_AI_DOLLARS}
                  step={0.01}
                  defaultValue={draft?.aiDollars ?? giftDefaults.aiDollars}
                />
              </GiftField>
              <GiftField id="computerHours" label="Monthly computer hours">
                <Input
                  id="computerHours"
                  name="computerHours"
                  type="number"
                  required
                  min={0}
                  max={GIFT_MAX_COMPUTER_HOURS}
                  step={0.25}
                  defaultValue={
                    draft?.computerHours ?? giftDefaults.computerHours
                  }
                />
              </GiftField>
            </div>
          </fieldset>
          <div className="space-y-3 border-t pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">Starter bots (optional)</h3>
              <span className="text-sm text-muted-foreground">
                {bots.length} of {GIFT_MAX_BOTS}
              </span>
            </div>
            <p className="text-sm text-muted-foreground">
              Recipients can connect unlimited apps. Their existing bots and
              these starter bots must fit within Pro’s {GIFT_MAX_BOTS}-bot
              limit.
            </p>
            {bots.map((bot, index) => (
              <fieldset
                key={bot.key}
                className="min-w-0 space-y-4 rounded-xl bg-muted/40 p-4"
                aria-label={`Bot ${index + 1}`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium">Bot {index + 1}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Remove bot ${index + 1}`}
                    onClick={() =>
                      setBots((current) =>
                        current.filter((item) => item.key !== bot.key)
                      )
                    }
                  >
                    <XIcon aria-hidden="true" />
                  </Button>
                </div>
                <GiftField id={`role-${bot.key}`} label="Starting role">
                  <NativeSelect
                    id={`role-${bot.key}`}
                    className="w-full"
                    value={bot.roleId}
                    onChange={(event) => {
                      const role = roles.find(
                        ({ id }) => id === event.target.value
                      )
                      editBot(
                        bot.key,
                        role
                          ? { roleId: role.id, name: role.name, job: role.job }
                          : { roleId: "" }
                      )
                    }}
                  >
                    <NativeSelectOption value="">Custom bot</NativeSelectOption>
                    {roles.map((role) => (
                      <NativeSelectOption key={role.id} value={role.id}>
                        {role.name} · {role.job}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                </GiftField>
                <div className="grid gap-4 sm:grid-cols-2">
                  <GiftField id={`name-${bot.key}`} label="Bot name">
                    <Input
                      id={`name-${bot.key}`}
                      required
                      maxLength={50}
                      value={bot.name}
                      onChange={(event) =>
                        editBot(bot.key, { name: event.target.value })
                      }
                    />
                  </GiftField>
                  <GiftField id={`job-${bot.key}`} label="Job">
                    <Input
                      id={`job-${bot.key}`}
                      required
                      maxLength={100}
                      value={bot.job}
                      onChange={(event) =>
                        editBot(bot.key, { job: event.target.value })
                      }
                    />
                  </GiftField>
                </div>
                <GiftField
                  id={`note-${bot.key}`}
                  label="What should this bot know? (optional)"
                >
                  <Textarea
                    id={`note-${bot.key}`}
                    maxLength={500}
                    rows={2}
                    value={bot.note}
                    onChange={(event) =>
                      editBot(bot.key, { note: event.target.value })
                    }
                  />
                </GiftField>
                <GiftRoutineFields
                  routine={bot.routine}
                  onChange={(routine) => editBot(bot.key, { routine })}
                />
              </fieldset>
            ))}
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={bots.length >= GIFT_MAX_BOTS}
              onClick={() =>
                setBots((current) => [
                  ...current,
                  {
                    key: (current.at(-1)?.key ?? 0) + 1,
                    roleId: "",
                    name: "",
                    job: "",
                    note: "",
                  },
                ])
              }
            >
              <PlusIcon aria-hidden="true" /> Add a bot
            </Button>
          </div>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <Button type="submit" className="w-full sm:w-auto">
            {pending ? "Creating gift…" : "Create gift"}
          </Button>
        </fieldset>
      </form>
    </section>
  )
}

function GiftField({
  id,
  label,
  children,
}: {
  id: string
  label: string
  children: ReactNode
}) {
  return (
    <div className="grid min-w-0 gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  )
}
