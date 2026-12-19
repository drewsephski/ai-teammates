"use client"

import Link from "next/link"
import { useState, useTransition } from "react"
import { ANTHROPIC_CONSENT_VERSION, type AIConsent } from "@/lib/ai-consent"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"

export function AnthropicPermission({
  allowed,
  saveAction,
}: {
  allowed: boolean | null
  saveAction: (input: AIConsent) => Promise<AIConsent>
}) {
  const [pending, startTransition] = useTransition()
  const [failed, setFailed] = useState(false)

  function changePermission() {
    if (allowed === null || pending) return
    setFailed(false)
    startTransition(async () => {
      try {
        await saveAction({
          version: allowed ? null : ANTHROPIC_CONSENT_VERSION,
        })
      } catch {
        setFailed(true)
      }
    })
  }

  return (
    <Card className="rounded-2xl bg-muted/50 py-6 ring-0 [--card-spacing:1.5rem]">
      <CardHeader>
        <CardTitle>AI data sharing</CardTitle>
        <CardDescription>
          With your permission, Krafty uses Anthropic’s Claude Haiku for this
          account. It receives your messages and relevant history, memories,
          connected app data, tool results, files and screenshots. Without
          permission or when Claude is unavailable, Krafty uses OpenAI’s GPT
          through Neon.{" "}
          <Link className="underline" href="/privacy">
            Privacy policy
          </Link>
        </CardDescription>
      </CardHeader>
      <CardContent>
        {allowed === null ? (
          <p role="alert">
            Couldn’t load your permission. Refresh to try again.
          </p>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              onClick={changePermission}
              variant={allowed ? "outline" : "default"}
              disabled={pending}
            >
              {pending
                ? "Saving…"
                : allowed
                  ? "Withdraw Anthropic permission"
                  : "Allow sharing with Anthropic"}
            </Button>
            {failed && (
              <p role="alert">
                Couldn’t save your permission. Please try again.
              </p>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
