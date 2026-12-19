import { z } from "zod"

// Only these read contracts have a known stable ID, list and opaque cursor.
// Never infer pagination from arbitrary provider output or follow a returned URL.
const sources = new Map([
  [
    "GMAIL_FETCH_EMAILS",
    { toolkit: "gmail", list: "messages", cursor: "page_token" },
  ],
  [
    "OUTLOOK_QUERY_EMAILS",
    { toolkit: "outlook", list: "value", cursor: "page_token" },
  ],
  [
    "GOOGLECALENDAR_EVENTS_LIST",
    { toolkit: "googlecalendar", list: "items", cursor: "pageToken" },
  ],
  [
    "GOOGLEDRIVE_LIST_FILES",
    { toolkit: "googledrive", list: "files", cursor: "pageToken" },
  ],
])

export const SCAN_PAGE_LIMIT = 64
const RECORD_LIMIT = 10_000
const COLLECTION_CHARS = 32_000
const record = z.record(z.string(), z.unknown())
const page = z.object({
  accountId: z.string().min(1),
  toolkit: z.string(),
  resultType: z.literal("completed"),
  status: z.literal("succeeded"),
  error: z.null().optional(),
  truncated: z.literal(false).optional(),
  data: record,
})

export async function scanConnector({
  slug,
  toolkit,
  input,
  schema,
  mode,
  accountId,
  signal,
  takePage,
  read,
}: {
  slug: string
  toolkit: string
  schema: Record<string, unknown>
  input: Record<string, unknown>
  mode: "count" | "collect"
  accountId?: string
  signal?: AbortSignal
  takePage: () => boolean
  read: (args: Record<string, unknown>, accountId?: string) => Promise<string>
}) {
  const source = sources.get(slug)
  const fail = (message: string) =>
    JSON.stringify({ status: "failed", code: "INVALID_SCAN", message })
  if (!source || source.toolkit !== toolkit)
    return fail("This action does not support scans. Nothing ran.")
  const fields = schema.properties
  if (
    !fields ||
    typeof fields !== "object" ||
    !Object.hasOwn(fields, source.cursor) ||
    Object.keys(input).some((key) => !Object.hasOwn(fields, key))
  )
    return fail(
      "The loaded schema must support the cursor and all search parameters."
    )
  if (
    input.pageToken != null ||
    input.page_token != null ||
    input.skip ||
    input.syncToken
  )
    return fail(
      "Start a scan on the first page without a cursor, offset or sync token."
    )
  if (
    input.fields != null &&
    (typeof input.fields !== "string" ||
      !input.fields
        .split(",")
        .some((field) => field.trim() === "nextPageToken"))
  )
    return fail(
      "Include nextPageToken and record IDs in the fields selector or omit fields."
    )

  // Ask for IDs alone on count scans when the discovered contract supports it.
  // Preserve every filter and use the same projection on subsequent pages.
  if (mode === "count") {
    if (toolkit === "gmail" && Object.hasOwn(fields, "ids_only"))
      input = { ...input, ids_only: true }
    if (toolkit === "googledrive" && Object.hasOwn(fields, "fields"))
      input = { ...input, fields: "id,nextPageToken" }
    if (toolkit === "googlecalendar" && Object.hasOwn(fields, "fields"))
      input = { ...input, fields: "items(id),nextPageToken" }
  }

  const seen = new Set<string>()
  const cursors = new Set<string>()
  const records: Record<string, unknown>[] = []
  let chars = 0
  let pages = 0
  let args = input
  function summary(reason?: string) {
    return JSON.stringify({
      status: reason ? "partial" : "succeeded",
      ...(!reason && { resultType: "completed" }),
      toolkit,
      accountId,
      data: {
        complete: !reason,
        pages,
        count: seen.size,
        ...(mode === "collect" && { records }),
      },
      ...(reason && {
        message:
          reason +
          " Report partial coverage. Do not claim a total or retry the same scan.",
      }),
    })
  }
  while (pages < SCAN_PAGE_LIMIT) {
    signal?.throwIfAborted()
    if (!takePage()) return summary("Turn limit reached.")
    const raw = await read(args, accountId)
    signal?.throwIfAborted()
    const value = JSON.parse(raw)
    // Preserve the ordinary tool's account picker, reconnect instructions and
    // provider errors. Do not expose earlier records after losing authorization.
    if (value?.status !== "succeeded") return raw
    const parsed = page.safeParse(value)
    if (
      !parsed.success ||
      parsed.data.toolkit !== toolkit ||
      (accountId && accountId !== parsed.data.accountId)
    )
      return summary(
        "Incomplete or unexpected page. Narrow the query or reduce page size."
      )
    accountId = parsed.data.accountId
    const data = parsed.data.data
    const rows = data[source.list]
    if (
      !Array.isArray(rows) ||
      data.truncated ||
      data.error ||
      data.successful === false ||
      data.incompleteSearch
    )
      return summary("The provider returned incomplete results.")
    for (const item of rows) {
      const row = record.safeParse(item)
      if (!row.success) return summary("Unexpected record.")
      const id =
        toolkit === "gmail" ? (row.data.messageId ?? row.data.id) : row.data.id
      if (typeof id !== "string" || !id.trim() || id.length > 1024)
        return summary("Missing record ID.")
      if (seen.has(id)) continue
      if (seen.size >= RECORD_LIMIT) return summary("Record limit reached.")
      if (mode === "collect") {
        chars += JSON.stringify(row.data).length
        if (chars > COLLECTION_CHARS)
          return summary("Collection limit reached. Narrow the filter.")
        records.push(row.data)
      }
      seen.add(id)
    }
    pages++
    const next =
      toolkit === "outlook" ? data.next_page_token : data.nextPageToken
    if (next == null || next === "") {
      if (
        data["@odata.nextLink"] ||
        data.next_page_token ||
        data.nextPageToken ||
        data.hasMore ||
        data.has_more
      )
        return summary("No supported continuation token.")
      return summary()
    }
    if (
      typeof next !== "string" ||
      !next.trim() ||
      next.length > 8192 ||
      cursors.has(next)
    )
      return summary("Invalid or repeated continuation token.")
    cursors.add(next)
    args = { ...input, [source.cursor]: next }
  }
  return summary("Page limit reached.")
}
