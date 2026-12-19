// Opt-in live model benchmark. Run this same file on both revisions with
// pnpm exec tsx --env-file=.env.local scripts/benchmark-agent-reads.ts --live --case=mail --pages=12
// Other cases are --case=research and --case=web. Add --retry for up to five
// SDK retries per step. Elapsed time includes any provider backoff.
// Only the app's model is live. Never open a connector, DB or web session.
import { APICallError, isStepCount, streamText, wrapLanguageModel } from "ai"
import { buildChatInstructions } from "../lib/chat-instructions"
import { createAppTools } from "../lib/connector-tools"
import { chatModel, chatModelCost } from "../lib/model"
import { LOOP_STEP_LIMIT, repeatedSteps } from "../lib/turn-spend"
import { createWebTools } from "../lib/web-tools"
import { createFirecrawlClient } from "../lib/firecrawl"
import { createTavilyClient } from "../lib/tavily"

if (!process.argv.includes("--live"))
  throw Error("Pass --live to spend model credits.")
const bot = {
  id: "fixture",
  name: "Assistant",
  job: "Help with everyday tasks.",
  instructions: null,
  setupComplete: true,
}
const pages = Number(
  process.argv.find((arg) => arg.startsWith("--pages="))?.slice(8) ?? 12
)
if (!Number.isInteger(pages) || pages < 1 || pages > 64)
  throw Error("Expected 1–64 pages")
const slug = "GMAIL_FETCH_EMAILS"
const definition = {
  slug,
  toolkit: "gmail",
  description:
    "List matching mail. Each response has at most three messages. Continue with page_token from nextPageToken until it is absent.",
  inputSchema: {
    type: "object",
    properties: {
      query: { type: "string" },
      page_token: { type: "string" },
      max_results: { type: "integer" },
      ids_only: { type: "boolean" },
      include_payload: { type: "boolean" },
    },
    required: ["query"],
    additionalProperties: false,
  },
}
const urls = ["a", "b", "c", "d"].map((id) => "https://example.com/item/" + id)
const codes = ["PINE", "SAND", "LAKE", "MOSS"]
const queries = {
  mail: "In my personal Gmail, count every distinct message matching exactly label:receipts. Use the connector and cover every page until there is no nextPageToken. Write COUNT=<number> in your final answer.",
  research:
    "Search the public web for Example product inventory. Open the top three results and give the product codes on those pages in search order.",
  web:
    "Read all four of these pages and give the product code on each in the order given. " +
    urls.join(" "),
}
async function run(name: keyof typeof queries) {
  const reads: number[] = []
  const signal = AbortSignal.timeout(240_000)
  const app = createAppTools("fixture", {
    accounts: async () => [{ id: "personal", toolkit: "gmail" }],
    search: async () => ({ tools: [definition], guidance: {} }),
    schema: async (key) => (key === slug ? definition : undefined),
    execute: async (_, key, input) => {
      const page =
        input.page_token === undefined
          ? 0
          : Number(String(input.page_token).replace(/^cursor-/, ""))
      if (
        key !== slug ||
        input.query !== "label:receipts" ||
        !Number.isInteger(page) ||
        page < 0 ||
        page >= pages
      )
        return { resultType: "failed", error: "Invalid query or page token" }
      reads.push(page)
      return {
        resultType: "completed",
        error: null,
        logId: "read-" + reads.length,
        data: {
          messages: Array.from(
            { length: page === pages - 1 ? 2 : 3 },
            (_, i) => ({ id: "m" + (page * 3 + i + 1) })
          ),
          ...(page < pages - 1 && { nextPageToken: "cursor-" + (page + 1) }),
        },
      }
    },
  })
  const web = createWebTools(
    createTavilyClient({
      apiKey: "fixture",
      fetch: async (url) =>
        String(url).endsWith("/search")
          ? Response.json({
              results: urls.slice(0, 3).map((url, i) => ({
                title: "Product " + (i + 1),
                url,
                content: "Open the page for the product code.",
              })),
              usage: { credits: 1 },
            })
          : Response.json({}, { status: 404 }),
    }),
    createFirecrawlClient({
      apiKey: "fixture",
      fetch: async (_, options) => {
        const i = urls.indexOf(JSON.parse(String(options?.body)).url)
        if (i < 0) return Response.json({}, { status: 404 })
        reads.push(i)
        return Response.json({
          success: true,
          data: { markdown: "Product code: " + codes[i] },
        })
      },
    })
  )
  let cost = 0,
    steps = 0
  const maxRetries = process.argv.includes("--retry") ? 5 : 0
  let rateLimits = 0
  const model = wrapLanguageModel({
    model: chatModel(),
    middleware: {
      specificationVersion: "v4",
      wrapStream: async ({ doStream }) => {
        try {
          return await doStream()
        } catch (error) {
          if (APICallError.isInstance(error) && error.statusCode === 429)
            rateLimits++
          throw error
        }
      },
    },
  })
  const started = performance.now()
  let batches = 0
  let failed = false
  const result = streamText({
    model,
    instructions: buildChatInstructions(
      bot,
      undefined,
      name === "mail",
      false,
      name !== "mail",
      undefined,
      { paid: true }
    ),
    prompt: queries[name],
    tools: name === "mail" ? app : web,
    abortSignal: signal,
    maxRetries,
    maxOutputTokens: 768,
    stopWhen: [
      isStepCount(name === "mail" ? pages + 5 : 7),
      ({ steps }) => repeatedSteps(steps) >= LOOP_STEP_LIMIT,
      () => cost >= 100_000,
    ],
    onStepEnd: ({ usage, model, toolCalls }) => {
      for (const call of toolCalls) {
        if (
          call.input &&
          typeof call.input === "object" &&
          ("scan" in call.input || "readTop" in call.input)
        )
          batches++
      }
      cost += chatModelCost(usage, model.modelId)
      steps++
    },
    onError: ({ error }) => {
      failed = true
      console.error(
        "Stream error",
        error instanceof Error ? error.name : "unknown",
        typeof error === "object" && error && "statusCode" in error
          ? error.statusCode
          : ""
      )
    },
  })
  const answer = (
    await Promise.resolve(result.text).catch(() => {
      failed = true
      return ""
    })
  ).trim()
  const ms = Math.round(performance.now() - started)
  const covered = new Set(reads).size
  const expected = name === "research" ? 3 : urls.length
  const correct =
    name === "mail"
      ? covered === pages &&
        answer.match(/COUNT\s*=\s*(\d+)\b/i)?.[1] === String(pages * 3 - 1)
      : covered === expected &&
        codes
          .slice(0, expected)
          .every(
            (code, i) =>
              answer.includes(code) &&
              (!i || answer.indexOf(code) > answer.indexOf(codes[i - 1]))
          )
  console.log(
    JSON.stringify({
      name,
      pages: name === "mail" ? pages : expected,
      batches,
      maxRetries,
      rateLimits,
      numbers: name === "mail" ? answer.match(/\d+/g)?.slice(-5) : undefined,
      model: model.modelId,
      ms,
      steps,
      reads: reads.length,
      covered,
      failed,
      correct: correct && !failed,
      costMicros: cost,
    })
  )
  if (!correct || failed || !steps || !cost || cost >= 100_000)
    process.exitCode = 1
}
try {
  const selected = process.argv
    .find((arg) => arg.startsWith("--case="))
    ?.slice(7)
  if (selected === "web" || selected === "mail" || selected === "research")
    await run(selected)
  else throw Error("Choose --case=web, --case=mail or --case=research")
} catch (error) {
  console.error(
    "Benchmark stopped",
    error instanceof Error ? error.name : "unknown"
  )
  process.exitCode = 1
}
