"use client"

import { createContext } from "react"

export const BotDocs = createContext<{
  open: boolean
  show: (reply?: string) => void
  close: () => void
} | null>(null)
