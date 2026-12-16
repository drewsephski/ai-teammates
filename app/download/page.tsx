import type { Metadata } from "next"
import Image from "next/image"
import Link from "next/link"
import localFont from "next/font/local"
import { headers } from "next/headers"
import { auth } from "@clerk/nextjs/server"

import { AppWaitlist } from "@/components/app-waitlist"
import { AppDownloadQr } from "@/components/app-download-qr"
import { BotNavigation } from "@/components/landing/bot/navigation"
import styles from "@/components/landing/bot/bot-landing.module.css"
import {
  androidApkUrl,
  androidDownloadPath,
  detectMobilePlatform,
  iosAppStoreId,
  iosAppStoreUrl,
} from "@/lib/app-download"
import { brandName, productName } from "@/lib/marketing/site"
import page from "./download.module.css"

const botFont = localFont({
  src: "../../public/landing/bot/display.woff2",
  variable: "--font-bot",
  weight: "200 800",
  display: "swap",
})

const title = "Get the Krafty app for iPhone and Android"
const description = `Download ${productName} on the App Store for iPhone, or for Android. Join the waitlist for the Mac app.`

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/download" },
  openGraph: {
    url: "/download",
    title: `${title} · ${brandName}`,
    description,
  },
  twitter: { title: `${title} · ${brandName}`, description },
  // Safari's Smart App Banner on iPhone
  itunes: { appId: iosAppStoreId },
}

export default async function DownloadPage() {
  const [{ isAuthenticated }, requestHeaders] = await Promise.all([
    auth(),
    headers(),
  ])
  const workspaceHref = isAuthenticated
    ? "/workspace"
    : `/sign-in?redirect_url=${encodeURIComponent("/workspace")}`
  const device = detectMobilePlatform(requestHeaders.get("user-agent"))
  const androidReady = androidApkUrl(process.env.ANDROID_APK_URL) !== null

  const iphone = (
    <li key="ios" className={page.card}>
      <h2>iPhone</h2>
      {device === "ios" ? (
        <>
          <p>Get {brandName} on the App Store, then sign in with your account.</p>
          <a href={iosAppStoreUrl} className={styles.button}>
            Download on the App Store
          </a>
        </>
      ) : (
        <>
          <p>
            Scan the code with your iPhone&apos;s camera to open {brandName} on
            the App Store, then sign in with your account.
          </p>
          {device === null && (
            <div className={page.qr}>
              <AppDownloadQr
                size={176}
                value={iosAppStoreUrl}
                title="QR code that opens Krafty on the App Store"
              />
            </div>
          )}
          <a href={iosAppStoreUrl} className={page.textLink}>
            Open the App Store listing
          </a>
        </>
      )}
      <p className={page.note}>
        Available on the US App Store. Elsewhere, use {brandName} in Safari:
        it&apos;s the same account.
      </p>
    </li>
  )

  const android = (
    <li key="android" className={page.card}>
      <h2>Android</h2>
      {!androidReady ? (
        <p>The Android app is coming soon.</p>
      ) : device === "android" ? (
        <>
          <p>Install {brandName} straight from this page.</p>
          <a href={androidDownloadPath} className={styles.button}>
            Download for Android
          </a>
          <ol className={page.steps}>
            <li>Tap Download for Android.</li>
            <li>
              Open the file when it finishes. If Android asks, allow your
              browser to install apps.
            </li>
            <li>Open {brandName} and sign in with your account.</li>
          </ol>
        </>
      ) : (
        <>
          <p>
            Scan the code with your Android phone&apos;s camera to open this
            page there, then tap Download for Android.
          </p>
          {device === null && (
            <div className={page.qr}>
              <AppDownloadQr size={176} />
            </div>
          )}
          <a href={androidDownloadPath} className={page.textLink}>
            Download the APK on this device
          </a>
        </>
      )}
    </li>
  )

  return (
    <div className={`${styles.landing} ${botFont.variable}`} id="top">
      <a className={styles.skip} href="#main">
        Skip to content
      </a>
      <BotNavigation workspaceHref={workspaceHref} />
      <main id="main" className={styles.container}>
        <header className={`${styles.centerHeading} ${page.intro}`}>
          <h1>Good work travels with you.</h1>
          <p>
            {brandName} is on iPhone and Android, with a Mac app on the way.
            Sign in with the same account everywhere, including the web.
          </p>
        </header>
        <figure className={page.art}>
          <Image
            src="/marketing/visuals/pages/download.webp"
            alt="A cream laptop and phone glowing side by side, with a small rounded companion between them"
            fill
            priority
            sizes="(max-width: 1024px) 100vw, 976px"
            className={page.artImage}
          />
        </figure>
        <ul className={page.grid}>
          {device === "android" ? [android, iphone] : [iphone, android]}
        </ul>
        <div className={page.mac}>
          <AppWaitlist />
        </div>
      </main>
      <footer className={`${styles.container} ${page.footer}`}>
        <span>
          © {new Date().getFullYear()} {brandName}
        </span>
        <nav aria-label="Footer">
          <Link href="/">Home</Link>
          <Link href="/#pricing">Pricing</Link>
          <Link href="/support">Support</Link>
          <Link href="/privacy">Privacy policy</Link>
          <Link href="/terms">Terms of service</Link>
        </nav>
      </footer>
    </div>
  )
}
