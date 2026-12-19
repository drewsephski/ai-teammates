import { z } from "zod"

import { appIntent } from "@/lib/app-intent"
import { conceptApps, toolkitSlugPattern } from "@/lib/app-catalog-policy"
import { planLimits, type PlanTier } from "@/lib/billing-policy"
import { findStartingRole } from "@/lib/bot-templates"
import { containsSecret } from "@/lib/memory-policy"
import type { RoutineSchedule } from "@/lib/routine-policy"

export const jobs = {
  inbox: "Inbox replies",
  clients: "Finding clients",
  release: "Release checks",
  morning: "Morning rundown",
  research: "Research",
  recap: "Friday recap",
  invoices: "Chasing invoices",
  custom: "Something else",
}
export const roles = {
  freelancer: "Freelancer or agency",
  founder: "Founder or small business",
  developer: "Developer",
  creator: "Marketer or creator",
  other: "Other",
}
export const frequencies = {
  ask: "Only when I ask",
  morning: "Every morning",
  weekdays: "Every weekday",
  friday: "Every Friday",
}
export const styles = {
  short: "Short summary",
  detailed: "Detailed",
  drafts: "Drafts ready to approve",
}

const styleInstructions = {
  short: "Keep it short. Lead with what needs a reply or decision.",
  detailed: "Include the evidence, open questions and next steps.",
  drafts:
    "Prepare ready-to-review drafts and flag missing details. Ask for approval before sending or changing anything.",
}

// Use the existing identities and roles. A marketing template's literal
// starter prompt can hard-code other providers, schedules and sample data.
const templates = {
  inbox: "email-assistant",
  clients: "sales-outbound",
  release: "code",
  morning: "chief-of-staff",
  research: "research",
  recap: "project-coordinator",
  invoices: "follow-up",
}
const suggestions = {
  inbox: ["gmail", "outlook", "hubspot", "slack"],
  clients: ["hubspot", "salesforce", "googlesheets", "gmail", "outlook"],
  release: ["github", "gitlab", "linear", "jira", "slack"],
  morning: ["googlecalendar", "gmail", "outlook", "slack", "notion"],
  research: ["googledrive", "notion", "googledocs", "slack"],
  recap: ["slack", "googlecalendar", "github", "notion", "googlesheets"],
  invoices: ["quickbooks", "stripe", "gmail", "outlook", "googlesheets"],
  custom: ["gmail", "slack", "googledrive", "notion"],
}

export const siteSchema = z
  .string()
  .trim()
  .min(1, "Enter a site name or URL.")
  .max(160)
  .refine((value) => {
    if (containsSecret(value) || /[\r\n]/.test(value)) return false
    if (!/^[a-z][a-z0-9+.-]*:/i.test(value)) return !/[?@#]/.test(value)
    if (!URL.canParse(value)) return false
    const url = new URL(value)
    return (
      ["http:", "https:"].includes(url.protocol) &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
    )
  }, "Use a site name or a public address without sign-in details or query parameters.")

const appSchema = z.object({
  slug: z.string().regex(toolkitSlugPattern),
  name: z.string().trim().min(1).max(120),
  noAuth: z.boolean(),
})
export type SetupApp = z.infer<typeof appSchema> & {
  logo?: string
  category?: string
}
export const answersSchema = z
  .object({
    job: z.enum(Object.keys(jobs) as (keyof typeof jobs)[]),
    custom: z
      .string()
      .trim()
      .max(100)
      .refine(
        (value) => !containsSecret(value),
        "Leave passwords and keys out of the job."
      ),
    role: z.enum(Object.keys(roles) as (keyof typeof roles)[]),
    apps: z.array(appSchema),
    sites: z.array(siteSchema),
    frequency: z.enum(Object.keys(frequencies) as (keyof typeof frequencies)[]),
    style: z.enum(Object.keys(styles) as (keyof typeof styles)[]),
  })
  .refine((a) => a.job !== "custom" || !!a.custom, "Describe the job.")
export type SetupAnswers = z.infer<typeof answersSchema>
export type SetupContext = {
  answers?: SetupAnswers
  tier: PlanTier
  routineAvailable: boolean
  active: string[]
  occupied: string[]
  unavailable: boolean
}

export function suggestedSlugs(job: SetupAnswers["job"], custom: string) {
  if (job !== "custom") return suggestions[job]
  const named = appIntent(custom)?.apps.map((app) => app.toolkit) ?? []
  const terms = conceptApps(custom)
    .map((term) => term.replaceAll(" ", ""))
    .filter((term) => toolkitSlugPattern.test(term))
  return [...new Set([...named, ...terms, ...suggestions.custom])].slice(0, 6)
}

export function appSlots(context: SetupContext, apps: SetupApp[]) {
  return new Set([
    ...context.occupied,
    ...apps.filter((a) => !a.noAuth).map((a) => a.slug),
  ])
}

export function canSelect(
  context: SetupContext,
  apps: SetupApp[],
  app: SetupApp
) {
  const slots = appSlots(context, apps)
  return (
    app.noAuth ||
    slots.has(app.slug) ||
    slots.size < planLimits[context.tier].apps
  )
}

export function setupMemory({ role, style }: SetupAnswers) {
  return [
    role === "other" ? "" : `My role is ${roles[role].toLowerCase()}.`,
    styleInstructions[style],
  ]
    .filter(Boolean)
    .join(" ")
}

export function setupBot(answers: SetupAnswers) {
  const { job, custom, apps, sites } = answers
  const role = job === "custom" ? undefined : findStartingRole(templates[job])
  const sources = [...apps.map((app) => app.name), ...sites].join(", ")
  const from = sources ? `in ${sources}` : "using available sources"
  const work = {
    inbox: `Review up to ten unread threads from the past two days ${from}. Separate replies needed from waiting and FYI. Draft replies for the three most urgent threads and flag missing facts.`,
    clients: `Look for target companies ${from}. Check recent news and hiring signals on the web. Rank up to ten prospects with links and draft a personal introduction for the strongest lead.`,
    release: `Check the latest release ${from}. Inspect changes, failed checks, open blockers and missing tests. Give a release recommendation with links to the evidence. Do not deploy.`,
    morning: `Review today's calendar, unread messages and open commitments ${from}. Highlight meeting prep, replies due and the top three priorities.`,
    research: `Investigate the requested topic ${from} and on the public web. Compare independent sources, cite links and separate facts from inference. If no topic is clear, ask for one.`,
    recap: `Recap my week ${from}. Group completed work, unresolved blockers and next week's priorities. Link each item to its source.`,
    invoices: `Find overdue invoices ${from}. Check for payments and recent replies before drafting a polite reminder for each outstanding balance. Never guess amounts or due dates.`,
    custom: `Carry out this task ${from}: ${custom}. Verify the result against the original sources and report what you found.`,
  }[job]
  const access = [
    apps.length
      ? `Use the integrations for ${apps.map((a) => a.name).join(", ")}. If access is missing, ask me to connect the app in chat.`
      : "",
    sites.length
      ? `Open ${sites.map((s) => JSON.stringify(s)).join(", ")} in the shared cloud computer's browser. Ask me to sign in there myself when needed. Never ask for credentials in chat.`
      : "",
  ]
    .filter(Boolean)
    .join(" ")
  return {
    name: role?.name ?? "My assistant",
    job: role?.job ?? custom.trim(),
    avatar: role?.avatar ?? "blob:cloud:5",
    instructions: [
      work,
      access,
      setupMemory(answers),
      "Show the result in chat. Ask before sending or making changes. If blocked, ask only for the missing detail.",
    ]
      .filter(Boolean)
      .join("\n\n"),
  }
}

export function setupSchedule(
  frequency: SetupAnswers["frequency"]
): RoutineSchedule | undefined {
  if (frequency === "ask") return
  return {
    kind: "daily",
    days:
      frequency === "friday"
        ? [5]
        : frequency === "weekdays"
          ? [1, 2, 3, 4, 5]
          : [0, 1, 2, 3, 4, 5, 6],
    time: frequency === "friday" ? "16:00" : "08:00",
  }
}
