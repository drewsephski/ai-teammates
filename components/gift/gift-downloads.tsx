import {
  androidDownloadPath,
  iosAppStoreUrl,
  type MobilePlatform,
} from "@/lib/app-download"
import styles from "./gift-stage.module.css"

export function GiftDownloads({ device }: { device?: MobilePlatform | null }) {
  const iphone = (
    <a
      href={iosAppStoreUrl}
      target="_blank"
      rel="noreferrer"
      aria-label="Download for iPhone on the US App Store"
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M17.1 12.6c0-2.1 1.2-3.6 3-4.6a6.3 6.3 0 0 0-4.9-2.5c-1.7 0-3.3 1-4.1 1s-2.2-1-3.8-.9C4.4 5.7 2 8.4 2 12.3c0 2.4.9 5.1 2 6.9 1 1.5 2.1 3.5 3.8 3.5 1.5-.1 2.2-1 4.1-1 1.8 0 2.4 1 4 1 1.7 0 2.8-1.8 3.8-3.3.7-1.1 1.1-2.3 1.3-2.8a5.1 5.1 0 0 1-3.9-4ZM15.9.5c-1.2.1-2.7.9-3.5 1.8a5 5 0 0 0-1.2 3.4c1.3.1 2.7-.6 3.5-1.6a5 5 0 0 0 1.2-3.6Z" />
      </svg>
      <span>
        {device === "ios" ? (
          "Download on the App Store"
        ) : (
          <>
            iPhone<small>App Store</small>
          </>
        )}
      </span>
    </a>
  )
  const android = (
    <a
      href={androidDownloadPath}
      rel="noreferrer"
      aria-label="Download for Android (APK)"
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path
          fillRule="evenodd"
          d="M6.5 8.5 4.6 5.2a.5.5 0 0 1 .9-.5l1.9 3.3a12.2 12.2 0 0 1 9.2 0l1.9-3.3a.5.5 0 0 1 .9.5l-1.9 3.3A11.5 11.5 0 0 1 24 18H0a11.5 11.5 0 0 1 6.5-9.5ZM6.6 15a1.1 1.1 0 1 0 0-2.2 1.1 1.1 0 1 0 0 2.2Zm10.8 0a1.1 1.1 0 1 0 0-2.2 1.1 1.1 0 1 0 0 2.2Z"
        />
      </svg>
      <span>
        {device === "android" ? (
          "Download for Android (APK)"
        ) : (
          <>
            Android<small>APK download</small>
          </>
        )}
      </span>
    </a>
  )
  return (
    <nav
      aria-label="Download Krafty"
      className={styles.downloads}
      data-device={device}
    >
      {device === "android" ? android : iphone}
      {device === "android" ? iphone : android}
    </nav>
  )
}
