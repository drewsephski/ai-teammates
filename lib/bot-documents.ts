import type { DocumentFields } from "@/db/schema"

export const notesTemplate: DocumentFields = {
  title: "Notes",
  body: [
    "**Date / context:**  ",
    "**Source:** ",
    "",
    "## Topics",
    "- ",
    "",
    "## Decisions",
    "- ",
    "",
    "## Action items",
    "- [ ] Task:  ",
    "  Owner:  ",
    "  Due: ",
    "",
    "## Open questions",
    "- ",
  ].join("\n"),
}

export function documentTitle(body: string) {
  const first = body.trim().split(/\r?\n/, 1)[0]
  return (
    first
      .replace(/^#{1,6}\s+/, "")
      .replace(/[*_`]/g, "")
      .trim()
      .slice(0, 80)
      .replace(/[\uD800-\uDBFF]$/, "") || "Untitled"
  )
}

export const DOCUMENT_CHANGED = "This document changed on another device."
