import assert from "node:assert/strict"
import test from "node:test"
import { groupChatInsertSchema } from "../db/schema"
import { groupCreateRequest } from "../lib/group-create-request"

const values = groupChatInsertSchema.parse({
  name: " Group ",
  botIds: ["a", "b"],
})

test("only the same parsed name and ordered roster reuse a failed intent", async () => {
  let count = 0
  const request = groupCreateRequest(() => String(++count))
  const ids: string[] = []
  for (const input of [
    values,
    { ...values, name: "Group" },
    { ...values, name: "New" },
    { ...values, botIds: ["b", "a"] },
    { ...values, botIds: ["b", "c"] },
  ]) {
    await assert.rejects(
      request.submit(input, async (data, id) => {
        assert.equal(data, input)
        ids.push(id)
        throw Error("lost")
      })
    )
  }
  assert.deepEqual(ids, ["1", "1", "2", "3", "4"])
  request.dismiss()
  const save = async (_: typeof values, id: string) => id
  assert.equal(
    await request.submit({ ...values, botIds: ["b", "c"] }, save),
    "5"
  )
  assert.equal(
    await request.submit({ ...values, botIds: ["b", "c"] }, save),
    "6"
  )
})

test("double submit is ignored and an obsolete response cannot finish a reopened form", async () => {
  const request = groupCreateRequest()
  const response = Promise.withResolvers<string>()
  const first = request.submit(values, () => response.promise)
  assert.equal(
    await request.submit(values, async () => assert.fail()),
    undefined
  )
  request.dismiss()
  response.resolve("old")
  assert.equal(await first, undefined)
  assert.equal(await request.submit(values, async () => "new"), "new")
})
