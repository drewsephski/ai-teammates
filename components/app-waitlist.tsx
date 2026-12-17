"use client"

import { useId, useState, type FormEvent } from "react"
import Link from "next/link"
import { ArrowRightIcon, CheckIcon } from "lucide-react"
import { joinWaitlist } from "@/actions/app-waitlist"
import styles from "./app-waitlist.module.css"

// Shared by the download page and the in-app "Get the app" dialog.
export function useMacWaitlistSignup() {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState("")
  const [joined, setJoined] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    const data = new FormData(event.currentTarget)
    setError("")
    setPending(true)
    try {
      const result = await joinWaitlist({
        email: data.get("email"),
        platforms: ["mac"],
        website: data.get("website"),
      })
      if (result.ok) setJoined(true)
      else setError(result.error)
    } catch {
      setError("Couldn't connect. Check your connection and try again.")
    } finally {
      setPending(false)
    }
  }

  return { pending, error, joined, submit }
}

// The native Mac app's waitlist. The iPhone app is on the App Store and has
// its own download links (lib/app-download.ts).
export function AppWaitlist() {
  const id = useId()
  const { pending, error, joined, submit } = useMacWaitlistSignup()

  return (
    <section className={styles.panel} aria-labelledby={`${id}-title`}>
      <span className={styles.eyebrow}>Mac · Coming soon</span>
      <h2 id={`${id}-title`}>Krafty for Mac</h2>
      <p className={styles.description}>
        A native place for your bots on your Mac. Be first to hear when it’s
        ready. Until then, Krafty works in any browser.
      </p>
      {joined ? (
        <div className={styles.success} role="status">
          <CheckIcon size={24} aria-hidden="true" />
          <h3>You’re on the list.</h3>
          <p>We’ll email you when Krafty for Mac is ready.</p>
          <Link href="/workspace">
            Use Krafty on the web{" "}
            <ArrowRightIcon size={16} aria-hidden="true" />
          </Link>
        </div>
      ) : (
        <form className={styles.form} onSubmit={submit}>
          <label className={styles.emailLabel} htmlFor={`${id}-email`}>
            Email address
          </label>
          <div className={styles.submitRow}>
            <input
              id={`${id}-email`}
              name="email"
              type="email"
              autoComplete="email"
              placeholder="you@example.com"
              required
              maxLength={254}
              disabled={pending}
              aria-describedby={error ? `${id}-error` : undefined}
            />
            <button type="submit" disabled={pending}>
              {pending ? "Saving your spot…" : "Join the Mac waitlist"}
              <ArrowRightIcon size={18} aria-hidden="true" />
            </button>
          </div>
          <div className={styles.trap} aria-hidden="true">
            <label htmlFor={`${id}-website`}>Leave this empty</label>
            <input
              id={`${id}-website`}
              name="website"
              tabIndex={-1}
              autoComplete="off"
            />
          </div>
          {error && (
            <p id={`${id}-error`} className={styles.error} role="alert">
              {error}
            </p>
          )}
          <p className={styles.note}>
            Mac launch updates only. No account needed.{" "}
            <Link href="/privacy">Privacy policy</Link>
          </p>
        </form>
      )}
    </section>
  )
}
