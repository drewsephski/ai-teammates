import { z } from "zod"

// The waitlist is for the native Mac app. The iPhone app is on the App Store,
// so new iPhone signups are refused; earlier `iphone` rows stay in the table.
export const appWaitlistSchema = z.object({
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  platforms: z
    .array(z.enum(["mac"]))
    .min(1)
    .max(2) // Accept duplicate Mac selections from the original two-device form.
    .transform((values) => [...new Set(values)]),
  website: z.string().max(0).optional(),
})

// Platforms stored in app_waitlist, including closed ones
export type WaitlistPlatform = "mac" | "iphone"
export type WaitlistResult = { ok: true } | { ok: false; error: string }
