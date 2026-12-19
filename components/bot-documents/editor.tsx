import { useEffect, useState, useSyncExternalStore } from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { Controller, useForm } from "react-hook-form"
import { ChevronLeftIcon, EyeIcon, PencilIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Field, FieldError, FieldGroup } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Spinner } from "@/components/ui/spinner"
import { documentFieldsSchema, type DocumentFields } from "@/db/schema"
import { DOCUMENT_CHANGED } from "@/lib/bot-documents"
import type { Draft } from "./draft"
import { DocumentPreview } from "./preview"

export function DocumentEditor({
  draft,
  onBack,
}: {
  draft: Draft
  onBack: () => void
}) {
  const [preview, setPreview] = useState(false)
  const state = useSyncExternalStore(
    draft.subscribe,
    draft.status,
    draft.status
  )
  const form = useForm<DocumentFields>({
    resolver: zodResolver(documentFieldsSchema),
    defaultValues: draft.current(),
    mode: "onChange",
  })
  const { getValues, trigger } = form

  useEffect(() => {
    draft.start()
    if (!documentFieldsSchema.safeParse(getValues()).success) void trigger()
    return () => {
      void draft.flushPending()
    }
  }, [draft, getValues, trigger])

  function update(field: keyof DocumentFields, value: string) {
    form.setValue(field, value, { shouldDirty: true, shouldValidate: true })
    draft.change(getValues())
  }
  const error =
    state === "failed" || state === "conflict" || state === "invalid"
  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={form.handleSubmit(() => draft.flush())}
      onKeyDown={(event) => {
        if ((event.metaKey || event.ctrlKey) && event.key === "s") {
          event.preventDefault()
          event.currentTarget.requestSubmit()
        }
      }}
    >
      <div className="flex shrink-0 items-center justify-between gap-2 px-3 py-2">
        <Button type="button" variant="ghost" size="xs" onClick={onBack}>
          <ChevronLeftIcon />
          All docs
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="xs"
          onClick={() => setPreview(!preview)}
        >
          {preview ? (
            <>
              <PencilIcon />
              Edit
            </>
          ) : (
            <>
              <EyeIcon />
              Preview
            </>
          )}
        </Button>
      </div>
      <FieldGroup className="min-h-0 flex-1 gap-2 px-4 pb-3">
        <Controller
          name="title"
          control={form.control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <Input
                {...field}
                aria-label="Document title"
                autoFocus={!field.value}
                aria-invalid={fieldState.invalid}
                placeholder="Untitled"
                className="border-transparent bg-transparent px-1 text-xl font-medium md:text-xl dark:bg-transparent"
                onChange={(event) => update("title", event.target.value)}
              />
              <FieldError errors={[fieldState.error]} />
            </Field>
          )}
        />
        <Controller
          name="body"
          control={form.control}
          render={({ field, fieldState }) => (
            <Field className="min-h-0 flex-1" data-invalid={fieldState.invalid}>
              {preview ? (
                <DocumentPreview
                  body={field.value}
                  onChange={(body) => update("body", body)}
                />
              ) : (
                <Textarea
                  {...field}
                  aria-label="Document text"
                  aria-invalid={fieldState.invalid}
                  placeholder="Start writing… Markdown is supported."
                  autoFocus={!!getValues("title")}
                  className="field-sizing-fixed min-h-0 flex-1 resize-none rounded-lg border-transparent bg-transparent px-1 leading-relaxed dark:bg-transparent"
                  onChange={(event) => update("body", event.target.value)}
                />
              )}
              <FieldError errors={[fieldState.error]} />
            </Field>
          )}
        />
      </FieldGroup>
      <footer className="shrink-0 space-y-2 border-t border-border/60 px-4 py-3">
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {state === "conflict"
              ? DOCUMENT_CHANGED + " Save a copy to keep these edits."
              : state === "failed"
                ? "Couldn't save. Retry before closing this tab."
                : "Fix the highlighted fields to save."}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <span
            role="status"
            className="mr-auto flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground"
          >
            {state === "saving" && <Spinner />}
            {state === "new"
              ? "Saves as you type"
              : state === "saved"
                ? "Saved"
                : state === "saving"
                  ? "Saving…"
                  : "Unsaved"}
          </span>
          {error && (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={() => {
                if (window.confirm("Discard your unsaved changes?")) {
                  draft.discard()
                  onBack()
                }
              }}
            >
              Discard
            </Button>
          )}
          {(state === "conflict" ||
            (state === "failed" && draft.document())) && (
            <Button
              type="button"
              size="xs"
              variant="secondary"
              onClick={draft.saveCopy}
            >
              Save a copy
            </Button>
          )}
          {state !== "conflict" && (
            <Button
              type="submit"
              size="xs"
              disabled={state !== "changed" && state !== "failed"}
            >
              {state === "failed" ? "Retry" : "Save"}
            </Button>
          )}
        </div>
      </footer>
    </form>
  )
}
