import type { ComputerResume } from "@/lib/computer-control-policy"

// A Resume from a different chat can arrive before the original chat mounts.
// Keep the cursor in the signed-in session until that chat can receive it.
export function createComputerResumeChannel() {
  type Listener = (resume: ComputerResume) => void
  const pending = new Map<string, ComputerResume[]>()
  const listeners = new Map<string, Set<Listener>>()

  return {
    publish(resume: ComputerResume) {
      const listener = [...(listeners.get(resume.chatId) ?? [])].at(-1)
      if (listener) listener(resume)
      else
        pending.set(resume.chatId, [
          ...(pending.get(resume.chatId) ?? []),
          resume,
        ])
    },
    subscribe(chatId: string, listener: Listener) {
      const group = listeners.get(chatId) ?? new Set<Listener>()
      group.add(listener)
      listeners.set(chatId, group)
      const queued = pending.get(chatId) ?? []
      pending.delete(chatId)
      for (const resume of queued) listener(resume)
      return () => {
        group.delete(listener)
        if (!group.size) listeners.delete(chatId)
      }
    },
  }
}
