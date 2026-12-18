"use client"

import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react"
import { createComputerResumeChannel } from "@/lib/computer-resume-channel"

const ResumeContext = createContext<ReturnType<
  typeof createComputerResumeChannel
> | null>(null)

export function ComputerResumeProvider({ children }: { children: ReactNode }) {
  const [channel] = useState(createComputerResumeChannel)
  return <ResumeContext value={channel}>{children}</ResumeContext>
}

export function useComputerResume() {
  return useContext(ResumeContext)
}

export function useComputerResumeConfirmation(
  chatId: string,
  confirm: (inputSeq?: number) => void
) {
  const channel = useComputerResume()
  useEffect(
    () => channel?.subscribe(chatId, (resume) => confirm(resume.inputSeq)),
    [channel, chatId, confirm]
  )
}
