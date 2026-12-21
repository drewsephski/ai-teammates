"use client"

import { useLayoutEffect, useRef } from "react"
import { MAX_HELD_APPROVALS_PER_TURN } from "@/lib/approval-policy"
import type { approvalBatchStatus } from "@/actions/approvals"

type ReadStatus = typeof approvalBatchStatus
type Status = Awaited<ReturnType<ReadStatus>>[number]
type Listener = {
  id: string
  poll: boolean
  receive: (status: Status | undefined, current: () => boolean) => Promise<void>
}

// Isolate injected clients and signed-in sessions. No results are cached.
const clients = new WeakMap<
  object,
  Map<string, ReturnType<typeof createGroup>>
>()

function createGroup(batchId: string | null, read: ReadStatus) {
  const listeners = new Set<Listener>()
  let timer: number | undefined
  let reading = false
  let mutations = 0
  let generation = 0
  let immediate = false
  function schedule() {
    window.clearTimeout(timer)
    if (
      reading ||
      mutations ||
      !listeners.size ||
      document.visibilityState !== "visible"
    )
      return
    if (!immediate && ![...listeners].some((l) => l.poll)) return
    timer = window.setTimeout(refresh, immediate ? 0 : 3000)
  }
  function visible() {
    immediate = true
    schedule()
  }
  async function refresh() {
    if (reading || mutations || document.visibilityState !== "visible") return
    reading = true
    immediate = false
    const start = generation
    const snapshot = [...listeners]
    const ids = [...new Set(snapshot.map((l) => l.id))]
    const limit = MAX_HELD_APPROVALS_PER_TURN
    try {
      for (let i = 0; i < ids.length; i += limit) {
        if (
          start !== generation ||
          document.visibilityState !== "visible" ||
          !listeners.size
        )
          return
        const chunk = ids.slice(i, i + limit)
        const rows = await read(batchId, chunk)
        await Promise.allSettled(
          snapshot
            .filter((l) => chunk.includes(l.id))
            .map(async (listener) => {
              const current = () =>
                generation === start && listeners.has(listener)
              if (current())
                await listener.receive(
                  rows.find((row) => row.id === listener.id),
                  current
                )
            })
        )
      }
    } catch {
      // Keep the last known state until the next visible poll.
    } finally {
      reading = false
      schedule()
    }
  }
  document.addEventListener("visibilitychange", visible)
  return {
    subscribe(listener: Listener) {
      listeners.add(listener)
      schedule()
      return () => {
        listeners.delete(listener)
        if (!listeners.size) {
          window.clearTimeout(timer)
          document.removeEventListener("visibilitychange", visible)
          return true
        }
        return false
      }
    },
    begin() {
      generation++
      mutations++
      window.clearTimeout(timer)
      return () => {
        mutations--
        immediate = true
        schedule()
      }
    },
  }
}

export function useApprovalBatchStatus({
  client,
  session,
  batchId,
  id,
  enabled,
  poll,
  read,
  receive,
}: {
  client: object
  session: string
  batchId: string | null
  id: string
  enabled: boolean
  poll: boolean
  read: ReadStatus | undefined
  receive: Listener["receive"]
}) {
  const latest = useRef(receive)
  const groupRef = useRef<ReturnType<typeof createGroup> | null>(null)
  useLayoutEffect(() => {
    latest.current = receive
  })
  useLayoutEffect(() => {
    if (!enabled || !read) return
    const groups =
      clients.get(client) ?? new Map<string, ReturnType<typeof createGroup>>()
    clients.set(client, groups)
    const key = JSON.stringify([session, batchId, batchId === null ? id : null])
    const group = groups.get(key) ?? createGroup(batchId, read)
    groups.set(key, group)
    groupRef.current = group
    const unsubscribe = group.subscribe({
      id,
      poll,
      receive: (...args) => latest.current(...args),
    })
    return () => {
      groupRef.current = null
      if (unsubscribe()) groups.delete(key)
    }
  }, [client, session, id, batchId, read, enabled, poll])
  return () => groupRef.current?.begin()
}
