"use client"

import { useState } from "react"
import { Controller, useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"

import type {
  disconnectChatGPTPlan,
  listChatGPTModels,
  saveChatGPTPreference,
} from "@/actions/chatgpt"
import { Button } from "@/components/ui/button"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { toast } from "@/components/ui/toast"
import { chatgptPreferenceSchema, type ChatGPTPreference } from "@/db/schema"
import type { ChatGPTStatus } from "@/lib/chatgpt-connection"
import type { ChatGPTModelChoice } from "@/lib/chatgpt-model"

export function ConnectChatGPT({
  authorized,
  label,
}: {
  authorized: boolean
  label: string
}) {
  const [busy, setBusy] = useState(false)
  async function connect() {
    setBusy(true)
    try {
      const response = await fetch("/api/chatgpt/start", {
        method: "POST",
        redirect: "error",
        cache: "no-store",
      })
      if (response.status === 401) {
        toast.add({
          type: "error",
          title: "Couldn’t connect ChatGPT",
          description: "Sign in to Krafty again, then reconnect from Usage.",
        })
        return
      }
      if (!response.ok) throw new Error("Authorization unavailable")
      const { url } = await response.json()
      if (
        typeof url !== "string" ||
        new URL(url).origin !== "https://auth.openai.com"
      )
        throw new Error("Invalid authorization URL")
      window.location.assign(url)
    } catch {
      toast.add({
        type: "error",
        title: "Couldn’t connect ChatGPT",
        description: "Please try again.",
      })
    } finally {
      setBusy(false)
    }
  }
  return (
    <Button
      type="button"
      data-oai-siwc-button=""
      variant={authorized ? "outline" : "default"}
      className="self-start"
      disabled={busy}
      onClick={connect}
    >
      {busy && <Spinner data-icon="inline-start" />}
      {label}
    </Button>
  )
}

export function ChatGPTPreferences({
  status,
  listAction,
  saveAction,
  disconnectAction,
}: {
  status: ChatGPTStatus
  listAction: typeof listChatGPTModels
  saveAction: typeof saveChatGPTPreference
  disconnectAction: typeof disconnectChatGPTPlan
}) {
  const [models, setModels] = useState<ChatGPTModelChoice[]>([])
  const [loading, setLoading] = useState(false)
  const [disconnecting, setDisconnecting] = useState(false)
  const preference = { enabled: status.enabled, model: status.model }
  const form = useForm<ChatGPTPreference>({
    resolver: zodResolver(chatgptPreferenceSchema),
    defaultValues: preference,
    values: preference,
    resetOptions: { keepDirtyValues: true },
  })
  const busy = form.formState.isSubmitting || disconnecting || loading

  async function loadModels() {
    setLoading(true)
    try {
      const result = await listAction()
      if (result.ok) setModels(result.models)
      else
        toast.add({
          type: "error",
          title: "Couldn’t load ChatGPT models",
          description: result.message,
        })
    } catch {
      toast.add({
        type: "error",
        title: "Couldn’t load ChatGPT models",
        description: "Please try again.",
      })
    } finally {
      setLoading(false)
    }
  }

  async function disconnect() {
    setDisconnecting(true)
    try {
      const result = await disconnectAction()
      toast.add({
        type: result.revoked ? "success" : "warning",
        title: "ChatGPT plan disconnected",
        description: result.revoked
          ? "New replies will use Krafty AI. You can still sign in with ChatGPT."
          : "Krafty removed its access. To finish, disconnect Krafty in ChatGPT settings too.",
      })
    } catch {
      toast.add({
        type: "error",
        title: "Couldn’t disconnect ChatGPT",
        description: "Please try again.",
      })
    } finally {
      setDisconnecting(false)
    }
  }

  return (
    <form
      onSubmit={form.handleSubmit(async (values) => {
        try {
          const saved = await saveAction(values)
          if (!saved.ok) {
            toast.add({
              type: "error",
              title: "Couldn’t save your AI preference",
              description: saved.message,
            })
            return
          }
          form.reset({ enabled: saved.enabled, model: saved.model })
          toast.add({
            type: "success",
            title: saved.enabled
              ? "Using your ChatGPT plan"
              : "Using Krafty AI",
            description:
              "Your AI preference is saved. A reply already streaming may finish.",
          })
        } catch {
          toast.add({
            type: "error",
            title: "Couldn’t save your AI preference",
            description: "Please try again.",
          })
        }
      })}
    >
      <FieldGroup>
        {(status.authorized || status.enabled) && (
          <Controller
            name="enabled"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field orientation="horizontal" data-invalid={fieldState.invalid}>
                <div className="flex-1">
                  <FieldLabel htmlFor="chatgpt-enabled">
                    Use my ChatGPT plan
                  </FieldLabel>
                  <FieldDescription>
                    Turn off to use Krafty’s included AI allowance.
                  </FieldDescription>
                  <FieldError errors={[fieldState.error]} />
                </div>
                <Switch
                  id="chatgpt-enabled"
                  checked={field.value}
                  onCheckedChange={field.onChange}
                  aria-invalid={fieldState.invalid}
                  disabled={busy}
                />
              </Field>
            )}
          />
        )}
        {status.authorized && (
          <Controller
            name="model"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor="chatgpt-model">ChatGPT model</FieldLabel>
                <div className="flex flex-wrap items-center gap-2">
                  <NativeSelect
                    id="chatgpt-model"
                    ref={field.ref}
                    value={field.value ?? ""}
                    onBlur={field.onBlur}
                    onChange={(event) =>
                      field.onChange(event.target.value || null)
                    }
                    aria-invalid={fieldState.invalid}
                    disabled={busy}
                    className="w-full sm:w-auto"
                  >
                    <NativeSelectOption value="">Automatic</NativeSelectOption>
                    {status.model &&
                      !models.some((model) => model.id === status.model) && (
                        <NativeSelectOption value={status.model}>
                          {status.model}
                        </NativeSelectOption>
                      )}
                    {models.map((model) => (
                      <NativeSelectOption key={model.id} value={model.id}>
                        {model.name}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    onClick={loadModels}
                  >
                    {loading && <Spinner data-icon="inline-start" />}
                    {models.length ? "Refresh models" : "Load models"}
                  </Button>
                </div>
                <FieldDescription>
                  Automatic uses the first model offered by your ChatGPT
                  account.
                </FieldDescription>
                <FieldError errors={[fieldState.error]} />
              </Field>
            )}
          />
        )}
        <div className="flex flex-wrap gap-2">
          {(status.authorized || status.enabled) && (
            <Button type="submit" disabled={busy || !form.formState.isDirty}>
              {form.formState.isSubmitting && (
                <Spinner data-icon="inline-start" />
              )}
              Save preference
            </Button>
          )}
          {status.hasCredentials && (
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={disconnect}
            >
              {disconnecting && <Spinner data-icon="inline-start" />}Disconnect
              plan
            </Button>
          )}
        </div>
      </FieldGroup>
    </form>
  )
}
