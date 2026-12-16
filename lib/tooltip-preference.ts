"use client"

import { useSyncExternalStore } from "react"

const storageKey = "krafty-tooltips-disabled"
const changeEvent = "krafty-tooltips-change"
let fallbackDisabled = false

function readPreference() {
  try {
    return window.localStorage.getItem(storageKey) === "true"
  } catch {
    return fallbackDisabled
  }
}

function subscribe(callback: () => void) {
  window.addEventListener(changeEvent, callback)
  window.addEventListener("storage", callback)
  return () => {
    window.removeEventListener(changeEvent, callback)
    window.removeEventListener("storage", callback)
  }
}

export function useTooltipsDisabled() {
  return useSyncExternalStore(subscribe, readPreference, () => false)
}

export function setTooltipsDisabled(disabled: boolean) {
  fallbackDisabled = disabled
  try {
    window.localStorage.setItem(storageKey, String(disabled))
  } catch {
    // Keep the preference for this page when browser storage is unavailable.
  }
  window.dispatchEvent(new Event(changeEvent))
}
