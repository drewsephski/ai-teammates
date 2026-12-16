// Where the mobile apps come from. The iPhone app is on the US App Store. The
// Android build is an APK hosted outside the repo (`ANDROID_APK_URL`);
// `/download/android` redirects to it, so links and QR codes stay valid when a
// new build replaces the file. A native Mac app is still to come: its waitlist
// is separate (`components/app-waitlist.tsx`).

import { siteUrl } from "@/lib/marketing/site"

export type MobilePlatform = "android" | "ios"

/** The page a QR code or shared link opens on the phone. */
export const appDownloadPath = "/download"

/**
 * The production download page, so a QR code works from any checkout: a phone
 * can't reach a local dev server.
 */
export const appDownloadUrl = new URL(appDownloadPath, siteUrl).href

/** The iPhone app's App Store id, for Safari's Smart App Banner. */
export const iosAppStoreId = "6823162215"

/**
 * The iPhone app's App Store listing. It is published in the US storefront
 * only, so pages that link here keep the web app as the alternative.
 */
export const iosAppStoreUrl = `https://apps.apple.com/us/app/krafty-ai-teammates/id${iosAppStoreId}`

/** Stable link to the current Android APK. */
export const androidDownloadPath = "/download/android"

/**
 * The phone platform a browser is running on, or null on desktop. iPadOS
 * Safari reports itself as a Mac, so an iPad counts as desktop here and is
 * shown the App Store link and QR code like any other desktop.
 */
export function detectMobilePlatform(
  userAgent: string | null | undefined
): MobilePlatform | null {
  if (!userAgent) return null
  if (/android/i.test(userAgent)) return "android"
  if (/iphone|ipad|ipod/i.test(userAgent)) return "ios"
  return null
}

/**
 * The APK URL to redirect to, or null when it is missing or not https. A plain
 * http link would let a network attacker swap the installer.
 */
export function androidApkUrl(value: string | undefined): string | null {
  if (!value) return null
  try {
    const url = new URL(value.trim())
    return url.protocol === "https:" ? url.href : null
  } catch {
    return null
  }
}

/**
 * The GitHub repository behind an APK link such as
 * `https://github.com/<owner>/<repo>/releases/latest/download/Krafty.apk`, so
 * the latest release can be looked up. Null for any other host.
 */
export function githubReleaseRepo(apkUrl: string | null): string | null {
  if (!apkUrl) return null
  const url = new URL(apkUrl)
  if (url.hostname !== "github.com") return null
  const match = url.pathname.match(/^\/([\w.-]+)\/([\w.-]+)\/releases\//)
  return match ? `${match[1]}/${match[2]}` : null
}

/**
 * The Android build number a release names: tag `android-1.0.0-build10`, or
 * "(build 6)" in its title. Null when neither says.
 */
export function releaseBuildNumber(release: {
  tag_name?: unknown
  name?: unknown
}): number | null {
  for (const text of [release.tag_name, release.name]) {
    const match = typeof text === "string" && text.match(/build\s*(\d+)/i)
    if (match) return Number(match[1])
  }
  return null
}
