import type { TriggerChatTransport } from "@trigger.dev/sdk/chat"
import type { UIMessageChunk } from "ai"
import type { ChatUIMessage } from "../../lib/sandbox-tools"

type Record = {
  id: number
  chunk: UIMessageChunk | { type: "trigger:turn-complete" }
  headers?: [string, string][]
}

// In-memory durable session at the network seam; the actual SDK still parses SSE.
export class ChatServer {
  readonly records: Record[] = []
  readonly inputs: { kind: string }[] = []
  readonly connections: { chatId: string; cursor: string | null }[] = []
  readonly readers = new Set<ReadableStreamDefaultController<Uint8Array>>()
  messages: ChatUIMessage[] = []
  savedCursor?: string
  settled = true
  starts = 0
  recordHeaders = false
  private answerId = "answer"

  loadTranscript = async () => ({
    messages: structuredClone(this.messages),
    cursors: { lastOutEventId: this.savedCursor },
  })

  startSession = async () => {
    this.starts++
    return { publicAccessToken: "test-token" }
  }

  private encode(record: Record) {
    if (this.recordHeaders) {
      const batch = {
        records: [
          {
            seq_num: record.id,
            timestamp: Date.now(),
            body: record.headers
              ? ""
              : JSON.stringify({ data: record.chunk, id: `part-${record.id}` }),
            headers: record.headers ?? [],
          },
        ],
      }
      return new TextEncoder().encode(
        `event: batch\ndata: ${JSON.stringify(batch)}\n\n`
      )
    }
    return new TextEncoder().encode(
      `id: ${record.id}\ndata: ${JSON.stringify(record.chunk)}\n\n`
    )
  }

  write(chunk: Record["chunk"], headers?: Record["headers"]) {
    const record = { id: this.records.length + 1, chunk, headers }
    this.records.push(record)
    for (const reader of this.readers) reader.enqueue(this.encode(record))
  }

  begin(text = "Still researching", messageId = "answer") {
    this.settled = false
    this.answerId = messageId
    this.write({ type: "start", messageId })
    this.write({ type: "text-start", id: "text" })
    this.write({ type: "text-delta", id: "text", delta: text })
  }

  turnComplete(inputSeq: number) {
    this.write({ type: "trigger:turn-complete" }, [
      ["trigger-control", "turn-complete"],
      ["session-in-event-id", String(inputSeq)],
    ])
  }

  finish(text = "Still researching. Finished.", inputSeq?: number) {
    this.write({ type: "text-delta", id: "text", delta: ". Finished." })
    this.write({ type: "text-end", id: "text" })
    this.write({ type: "finish" })
    if (inputSeq === undefined) this.write({ type: "trigger:turn-complete" })
    else this.turnComplete(inputSeq)
    this.messages.push({
      id: this.answerId,
      role: "assistant",
      parts: [{ type: "text", text, state: "done" }],
    })
    this.savedCursor = String(this.records.length)
    this.settled = true
  }

  fetch: NonNullable<
    ConstructorParameters<typeof TriggerChatTransport>[0]["fetch"]
  > = async (url, init) => {
    const chatId = decodeURIComponent(
      String(url).split("/sessions/")[1].split("/")[0]
    )
    if (String(url).endsWith("/append")) {
      const input = JSON.parse(String(init?.body))
      this.inputs.push(input)
      if (input.kind === "message") {
        this.settled = false
        this.messages.push(input.payload.message)
      }
      return Response.json({ seq: this.inputs.length })
    }
    const cursor = new Headers(init?.headers).get("Last-Event-ID")
    this.connections.push({ chatId, cursor })
    const settled = this.settled
    let reader: ReadableStreamDefaultController<Uint8Array>
    const body = new ReadableStream<Uint8Array>({
      start: (controller) => {
        reader = controller
        for (const record of this.records)
          if (record.id > Number(cursor ?? 0))
            controller.enqueue(this.encode(record))
        if (settled) controller.close()
        else {
          this.readers.add(controller)
          init?.signal?.addEventListener(
            "abort",
            () => {
              if (this.readers.delete(controller)) controller.close()
            },
            { once: true }
          )
        }
      },
      cancel: () => {
        this.readers.delete(reader)
      },
    })
    return new Response(body, {
      headers: {
        "content-type": "text/event-stream",
        ...(this.recordHeaders && { "X-Stream-Version": "v2" }),
        ...(settled && { "X-Session-Settled": "true" }),
      },
    })
  }
}
