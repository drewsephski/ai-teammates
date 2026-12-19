import "./helpers/dom"
import assert from "node:assert/strict"
import { after, afterEach, before, test } from "node:test"
import { act, cleanup, fireEvent, render } from "@testing-library/react"
import { StrictMode, useState } from "react"
import { startTestDatabase } from "./helpers/test-db"
import { BotDocs } from "../components/bot-documents/context"
import {
  createDraft,
  pendingDrafts,
  type DocumentsApi,
  type Draft,
} from "../components/bot-documents/draft"
import { DocumentEditor } from "../components/bot-documents/editor"
import { DocumentList } from "../components/bot-documents/list"
import { ChatMessageActions } from "../components/chat-message-actions"
import { documentTitle, notesTemplate } from "../lib/bot-documents"
import { bots, type BotDocument } from "../db/schema"

let database: Awaited<ReturnType<typeof startTestDatabase>>
let api: DocumentsApi
const botId = "test_bot"
before(async () => {
  database = await startTestDatabase()
  const { db } = await import("../db")
  const docs = await import("../services/bot-documents")
  await db
    .insert(bots)
    .values({ id: botId, userId: "user", name: "Scout", job: "Writer" })
  api = {
    createDocument: docs.createDocument.bind(null, "user"),
    listDocuments: docs.listDocuments.bind(null, "user"),
    getDocument: docs.getDocument.bind(null, "user"),
    updateDocument: docs.updateDocument.bind(null, "user"),
    deleteDocument: docs.deleteDocument.bind(null, "user"),
  }
})
afterEach(cleanup)
after(async () => {
  await database?.stop()
})

function Workspace() {
  const [draft, setDraft] = useState<Draft | null>(null)
  return draft ? (
    <DocumentEditor draft={draft} onBack={() => setDraft(null)} />
  ) : (
    <DocumentList botId={botId} api={api} onOpen={setDraft} />
  )
}

test("a template is editable, tasks persist through preview, back and reopening", async () => {
  const view = render(
    <StrictMode>
      <Workspace />
    </StrictMode>
  )
  await view.findByText("No docs yet", {}, { timeout: 10000 })
  fireEvent.click(view.getByRole("button", { name: "Notes template" }))
  await view.findByText("Saved", {}, { timeout: 10000 })
  const title = view.getByRole("textbox", { name: "Document title" })
  const body = view.getByRole("textbox", {
    name: "Document text",
  }) as HTMLTextAreaElement
  assert.equal(body.value, notesTemplate.body)
  fireEvent.change(title, { target: { value: "Planning" } })
  const text = notesTemplate.body
    .replace("Task:", "Send notes")
    .concat("\n- [ ] Send notes")
  fireEvent.change(body, { target: { value: text } })
  fireEvent.click(view.getByRole("button", { name: "Preview" }))
  const checks = view.getAllByRole("checkbox", { name: "Send notes" })
  assert.equal(checks.length, 2)
  fireEvent.click(checks[1])
  fireEvent.click(view.getByRole("button", { name: "All docs" }))
  fireEvent.click(await view.findByText("Planning", {}, { timeout: 10000 }))
  const reopened = (await view.findByRole(
    "textbox",
    {
      name: "Document text",
    },
    { timeout: 10000 }
  )) as HTMLTextAreaElement
  assert.equal(
    reopened.value,
    text.replace(/\[ \] Send notes$/, "[x] Send notes")
  )
  assert.equal((await api.listDocuments(botId)).length, 1)
  fireEvent.click(view.getByText("All docs"))
  await view.findByText("Planning", {}, { timeout: 10000 })
  fireEvent.click(view.getByLabelText("Duplicate Planning"))
  await view.findByText("Saved", {}, { timeout: 10000 })
  const copies = await api.listDocuments(botId)
  assert.deepEqual(
    copies.map((doc) => doc.title),
    ["Copy of Planning", "Planning"]
  )
  assert.equal(
    (await api.getDocument(botId, copies[0].id)).body,
    reopened.value
  )
})

test("Save to Docs creates an independent Markdown copy and flushes on closing", async () => {
  const text = "# Brief\n\n**Original**"
  let draft: Draft | undefined
  const actions = render(
    <BotDocs
      value={{
        open: false,
        close() {},
        show(reply) {
          assert.equal(reply, text)
          draft = createDraft(api, botId, {
            title: documentTitle(reply),
            body: reply,
          })
        },
      }}
    >
      <ChatMessageActions text={text} />
    </BotDocs>
  )
  fireEvent.click(actions.getByRole("button", { name: "Save to Docs" }))
  assert.ok(draft)
  const editor = render(<DocumentEditor draft={draft} onBack={() => {}} />)
  await editor.findByText("Saved", {}, { timeout: 10000 })
  const saved = draft.document()
  assert.ok(saved)
  assert.equal(saved.body, text)
  assert.equal(saved.title, "Brief")
  fireEvent.change(editor.getByRole("textbox", { name: "Document text" }), {
    target: { value: "New draft" },
  })
  editor.unmount()
  await draft.flush()
  assert.equal((await api.getDocument(botId, saved.id)).body, "New draft")
})

test("typing during creation serializes edits and failed saves can be retried", async () => {
  const creation = Promise.withResolvers<BotDocument>()
  let attempts = 0
  const draft = createDraft(
    {
      ...api,
      createDocument: () => creation.promise,
      updateDocument: async (_botId, id, input) => {
        assert.equal(input.revision, 1)
        if (!attempts++) throw new Error("offline")
        return { ...input, id, revision: 2, updatedAt: new Date() }
      },
    },
    botId,
    { title: "", body: "" }
  )
  draft.start()
  assert.equal(draft.status(), "new")
  draft.change({ title: "Title", body: "One" })
  const writing = draft.flush()
  draft.change({ title: "Title", body: "Two" })
  creation.resolve({
    title: "Title",
    body: "One",
    id: "doc",
    revision: 1,
    updatedAt: new Date(),
  })
  await writing
  assert.equal(draft.status(), "failed")
  assert.ok(pendingDrafts(botId).includes(draft))
  assert.equal(pendingDrafts("another").length, 0)
  await draft.flush()
  assert.equal(draft.document()?.body, "Two")
  assert.equal(draft.status(), "saved")
  assert.equal(pendingDrafts(botId).length, 0)
})

test("a stale draft can be saved separately without overwriting the other edit", async () => {
  const first = await api.createDocument(botId, {
    title: "Draft",
    body: "v1",
    requestId: "conflict",
  })
  const draft = createDraft(api, botId, first)
  await api.updateDocument(botId, first.id, { ...first, body: "v2" })
  const view = render(<DocumentEditor draft={draft} onBack={() => {}} />)
  fireEvent.change(view.getByLabelText("Document text"), {
    target: { value: "My edit" },
  })
  await act(async () => {
    await draft.flush()
  })
  fireEvent.click(view.getByRole("button", { name: "Save a copy" }))
  await view.findByText("Saved", {}, { timeout: 10000 })
  assert.equal((await api.getDocument(botId, first.id)).body, "v2")
  assert.notEqual(draft.document()?.id, first.id)
  assert.equal(draft.document()?.body, "My edit")
})

test("new docs wait for input, reject oversize edits without truncating and autosave corrections", async () => {
  const draft = createDraft(api, botId, { title: "", body: "" })
  const view = render(<DocumentEditor draft={draft} onBack={() => {}} />)
  assert.equal(draft.document(), null)
  const field = view.getByLabelText("Document text")
  const long = "x".repeat(20001)
  fireEvent.change(field, { target: { value: long } })
  await act(async () => {
    await draft.flush()
  })
  assert.equal(draft.status(), "invalid")
  assert.equal(draft.current().body, long)
  assert.equal(draft.document(), null)
  fireEvent.change(field, { target: { value: "First line\nSecond line" } })
  await view.findByText("Saved", {}, { timeout: 10000 })
  const doc = draft.document()
  assert.ok(doc)
  assert.equal(doc.title, "First line")
  assert.equal(doc.body, "First line\nSecond line")
})
