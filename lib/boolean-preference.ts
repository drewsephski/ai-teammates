"use client"

import { useSyncExternalStore } from "react"

// Same-tab subscribers need an explicit notification. Other tabs get storage events.
export function createBooleanPreference(storageKey: string) {
  const changeEvent = `${storageKey}-change`
  let pageValue: boolean | undefined

  function read() {
    if (pageValue !== undefined) return pageValue
    try {
      return window.localStorage.getItem(storageKey) === "true"
    } catch {
      return false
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

  function useValue() {
    return useSyncExternalStore(subscribe, read, () => false)
  }

  function set(value: boolean) {
    try {
      window.localStorage.setItem(storageKey, String(value))
      pageValue = undefined
    } catch {
      // Storage can be readable but full. Keep this page's choice in memory.
      pageValue = value
    }
    window.dispatchEvent(new Event(changeEvent))
  }

  return { useValue, set }
}
