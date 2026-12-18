"use client"

import { CodeBlock } from "@/components/ai-elements/code-block"
import { MessageResponse } from "@/components/ai-elements/message"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { ApprovalCard } from "@/components/approval-card"
import { Image } from "@/components/ai-elements/image"
import {
  Tool,
  ToolContent,
  ToolHeader,
  ToolInput,
  ToolOutput,
} from "@/components/ai-elements/tool"
import { computerHold, type ComputerHold } from "@/components/computer-hold"
import { isComputerBusy } from "@/lib/computer-lease-policy"
import type { ChatUIMessage } from "@/lib/sandbox-tools"
import type { SocialParser } from "@/lib/context-dev"
import { reviewRating } from "@/lib/review-records"
import {
  ArrowDownUpIcon,
  BookmarkPlusIcon,
  BookmarkXIcon,
  BrainIcon,
  PencilLineIcon,
  FilePenLineIcon,
  FileTextIcon,
  FolderSearchIcon,
  KeyboardIcon,
  LayoutGridIcon,
  MonitorUpIcon,
  MousePointerClickIcon,
  MousePointerIcon,
  MoveIcon,
  AppWindowIcon,
  ScanEyeIcon,
  ScanTextIcon,
  SquareTerminalIcon,
  TextCursorInputIcon,
  UsersRoundIcon,
  type LucideIcon,
  SettingsIcon,
  CircleHelpIcon,
  SearchIcon,
  GlobeIcon,
  MessageSquareWarningIcon,
  AtSignIcon,
  CalendarClockIcon,
  CalendarXIcon,
  ListChecksIcon,
  ShieldAlertIcon,
  ShieldCheckIcon,
  KeyRoundIcon,
  SheetIcon,
  TrophyIcon,
} from "lucide-react"

type ToolPart = Extract<
  ChatUIMessage["parts"][number],
  { type: `tool-${string}` }
>

// Ready, running, and finished labels describe the action without implying
// success before a tool has actually returned its result.
const toolTitles: Record<ToolPart["type"], [string, string, string]> = {
  "tool-searchWeb": ["Search web", "Searching web", "Searched web"],
  "tool-searchResearchTools": [
    "Find research tools",
    "Finding research tools",
    "Checked research tools",
  ],
  "tool-readWebPage": ["Read webpage", "Reading webpage", "Read webpage"],
  "tool-readReviews": ["Read reviews", "Reading reviews", "Read reviews"],
  "tool-readSocialMedia": [
    "Read social posts",
    "Reading social posts",
    "Read social posts",
  ],
  "tool-askUser": ["Question", "Question", "Answered question"],
  "tool-configureBot": [
    "Configure bot",
    "Saving configuration",
    "Configured bot",
  ],
  "tool-bash": ["Run command", "Running command", "Ran command"],
  "tool-readFile": ["Read file", "Reading file", "Read file"],
  "tool-writeFile": ["Save file", "Saving file", "Saved file"],
  "tool-listFiles": ["List files", "Listing files", "Listed files"],
  "tool-recall": ["Read memory", "Reading memory", "Read memory"],
  "tool-remember": ["Save memory", "Saving memory", "Saved memory"],
  "tool-updateMemory": ["Update memory", "Updating memory", "Updated memory"],
  "tool-forget": ["Forget memory", "Forgetting memory", "Forgot memory"],
  "tool-mouseClick": ["Click mouse", "Clicking mouse", "Clicked mouse"],
  "tool-mouseMove": ["Move mouse", "Moving mouse", "Moved mouse"],
  "tool-mouseDrag": ["Drag mouse", "Dragging mouse", "Dragged mouse"],
  "tool-mouseScroll": ["Scroll page", "Scrolling page", "Scrolled page"],
  "tool-keyboardType": ["Type text", "Typing text", "Typed text"],
  "tool-keyboardPress": ["Press key", "Pressing key", "Pressed key"],
  "tool-viewScreen": ["Check screen", "Checking screen", "Checked screen"],
  "tool-showScreen": ["Share screen", "Sharing screen", "Shared screen"],
  "tool-readScreen": ["Read screen", "Reading screen", "Read screen"],
  "tool-clickElement": ["Click", "Clicking", "Clicked"],
  "tool-fillElement": ["Fill in field", "Filling in field", "Filled in field"],
  "tool-openOnScreen": ["Open page", "Opening page", "Opened page"],
  "tool-saveEspnTeam": [
    "Save ESPN team",
    "Saving ESPN team",
    "Saved ESPN team",
  ],
  "tool-handoff": ["Ask teammate", "Asking teammate", "Asked teammate"],
  "tool-listTeammates": [
    "Find teammate",
    "Finding teammates",
    "Found teammates",
  ],
  "tool-createTeammate": [
    "Create specialist",
    "Creating specialist",
    "Created specialist",
  ],
  "tool-createGroupChat": [
    "Create group chat",
    "Creating group chat",
    "Created group chat",
  ],
  "tool-consultTeammate": [
    "Consult teammate",
    "Consulting teammate",
    "Teammate contributed",
  ],
  "tool-delegateToTeammate": [
    "Hand over task",
    "Handing over task",
    "Handed over task",
  ],
  "tool-findApps": ["Find apps", "Finding apps", "Found apps"],
  "tool-searchAppTools": [
    "Find app tools",
    "Finding app tools",
    "Found app tools",
  ],
  "tool-getAppToolSchema": [
    "Read app tool schema",
    "Reading app tool schema",
    "Read app tool schema",
  ],
  "tool-executeAppTool": [
    "Use connected app",
    "Using connected app",
    "App tool finished",
  ],
  "tool-reviewTracker": [
    "Review tracker",
    "Reviewing tracker",
    "Reviewed tracker",
  ],
  "tool-runApprovedAction": [
    "Run approved action",
    "Running approved action",
    "Ran approved action",
  ],
  "tool-requestComputerApproval": [
    "Request approval",
    "Requesting approval",
    "Approval requested",
  ],
  "tool-scheduleRoutine": [
    "Schedule routine",
    "Scheduling routine",
    "Scheduled routine",
  ],
  "tool-listRoutines": ["List routines", "Listing routines", "Listed routines"],
  "tool-updateRoutine": [
    "Update routine",
    "Updating routine",
    "Updated routine",
  ],
  "tool-deleteRoutine": [
    "Delete routine",
    "Deleting routine",
    "Deleted routine",
  ],
  "tool-requestSecret": [
    "Ask for API key",
    "Asking for API key",
    "Asked for API key",
  ],
}

const toolIcons: Record<ToolPart["type"], LucideIcon> = {
  "tool-searchWeb": SearchIcon,
  "tool-searchResearchTools": FolderSearchIcon,
  "tool-readWebPage": GlobeIcon,
  "tool-readReviews": MessageSquareWarningIcon,
  "tool-readSocialMedia": AtSignIcon,
  "tool-askUser": CircleHelpIcon,
  "tool-configureBot": SettingsIcon,
  "tool-bash": SquareTerminalIcon,
  "tool-readFile": FileTextIcon,
  "tool-writeFile": FilePenLineIcon,
  "tool-listFiles": FolderSearchIcon,
  "tool-recall": BrainIcon,
  "tool-remember": BookmarkPlusIcon,
  "tool-updateMemory": PencilLineIcon,
  "tool-forget": BookmarkXIcon,
  "tool-mouseClick": MousePointerClickIcon,
  "tool-mouseMove": MousePointerIcon,
  "tool-mouseDrag": MoveIcon,
  "tool-mouseScroll": ArrowDownUpIcon,
  "tool-keyboardType": TextCursorInputIcon,
  "tool-keyboardPress": KeyboardIcon,
  "tool-viewScreen": ScanEyeIcon,
  "tool-showScreen": MonitorUpIcon,
  "tool-readScreen": ScanTextIcon,
  "tool-clickElement": MousePointerClickIcon,
  "tool-fillElement": TextCursorInputIcon,
  "tool-openOnScreen": AppWindowIcon,
  "tool-saveEspnTeam": TrophyIcon,
  "tool-handoff": UsersRoundIcon,
  "tool-listTeammates": UsersRoundIcon,
  "tool-createTeammate": UsersRoundIcon,
  "tool-createGroupChat": UsersRoundIcon,
  "tool-delegateToTeammate": UsersRoundIcon,
  "tool-consultTeammate": UsersRoundIcon,
  "tool-findApps": LayoutGridIcon,
  "tool-searchAppTools": FolderSearchIcon,
  "tool-getAppToolSchema": FileTextIcon,
  "tool-executeAppTool": ArrowDownUpIcon,
  "tool-reviewTracker": SheetIcon,
  "tool-runApprovedAction": ShieldCheckIcon,
  "tool-requestComputerApproval": ShieldAlertIcon,
  "tool-scheduleRoutine": CalendarClockIcon,
  "tool-listRoutines": ListChecksIcon,
  "tool-updateRoutine": CalendarClockIcon,
  "tool-deleteRoutine": CalendarXIcon,
  "tool-requestSecret": KeyRoundIcon,
}

// Keep previews short even for pasted text. The complete value stays in details.
function preview(text?: string) {
  return text?.replace(/\s+/g, " ").trim().slice(0, 180)
}

function appToolError(part: ToolPart): string | undefined {
  // Another of the person's bots had the computer (lib/sandbox-tools.ts)
  if (part.state === "output-available" && isComputerBusy(part.output))
    return `${part.output.heldBy} was using the computer.`
  if (
    (part.type === "tool-searchWeb" ||
      part.type === "tool-readWebPage" ||
      part.type === "tool-readReviews" ||
      part.type === "tool-readSocialMedia") &&
    part.state === "output-available"
  )
    return part.output.status === "failed" ? part.output.message : undefined
  if (
    (part.type !== "tool-executeAppTool" &&
      part.type !== "tool-runApprovedAction" &&
      part.type !== "tool-getAppToolSchema" &&
      part.type !== "tool-searchAppTools") ||
    part.state !== "output-available"
  )
    return undefined
  try {
    const result = JSON.parse(part.output)
    if (["failed", "unknown", "requires_input"].includes(result.status))
      return [
        result.message,
        result.error,
        result.logId && `Log: ${result.logId}`,
        result.requestId && `Request: ${result.requestId}`,
      ]
        .filter((value) => typeof value === "string")
        .join("\n")
  } catch {
    // Historical results may be plain text.
  }
}

// The approval a held app action is waiting on, from its tool result
export function pendingApproval(part: ToolPart) {
  // A step on the computer: the output is the held request itself
  if (
    part.type === "tool-requestComputerApproval" &&
    part.state === "output-available" &&
    part.output.status === "approval_required"
  )
    return {
      approvalId: part.output.approvalId,
      summary: part.output.summary,
      toolkit: part.output.toolkit,
    }
  if (part.type !== "tool-executeAppTool" || part.state !== "output-available")
    return undefined
  try {
    const result = JSON.parse(part.output)
    if (
      result.status === "approval_required" &&
      typeof result.approvalId === "string"
    )
      return {
        approvalId: result.approvalId as string,
        summary: String(
          result.summary ?? part.input?.summary ?? part.input?.slug
        ),
        toolkit:
          typeof result.toolkit === "string" ? result.toolkit : undefined,
      }
  } catch {
    // Historical results may be plain text.
  }
}

// A step the computer refused on purpose, shown as a status, not a failure
function heldStep(part: ToolPart): ComputerHold | undefined {
  return part.state === "output-error"
    ? computerHold(part.errorText)
    : undefined
}

// How a held step reads in the tool row's status badge
const holdStates = {
  held: "approval-requested",
  declined: "approval-responded",
  unchecked: "output-available",
} as const

function routineError(part: ToolPart) {
  if (
    (part.type === "tool-scheduleRoutine" ||
      part.type === "tool-listRoutines" ||
      part.type === "tool-updateRoutine" ||
      part.type === "tool-deleteRoutine") &&
    part.state === "output-available" &&
    part.output.status === "failed"
  )
    return part.output.message
}

function toolSummary(part: ToolPart): string | undefined {
  const routineFailure = routineError(part)
  if (routineFailure) return preview(routineFailure)
  const appError = appToolError(part)
  if (appError) return preview(appError)
  const hold = heldStep(part)
  if (hold) return hold.summary
  if (part.state === "output-error") return preview(part.errorText)
  if (part.state === "output-denied") return "Execution was not approved"

  switch (part.type) {
    case "tool-searchResearchTools":
    case "tool-searchWeb":
      return preview(part.input?.query)
    case "tool-readWebPage":
    case "tool-readReviews":
    case "tool-readSocialMedia":
      return preview(part.input?.url)
    case "tool-bash":
      return preview(part.input?.command)
    case "tool-readFile":
    case "tool-writeFile":
    case "tool-listFiles":
      return preview(part.input?.path)
    case "tool-remember":
    case "tool-updateMemory":
      return preview(part.input?.content)
    case "tool-forget":
      return preview(part.input?.query) ?? "Saved memory"
    case "tool-recall":
      return part.state === "output-available"
        ? part.output.memories.length
          ? `${part.output.memories.length} found`
          : "Nothing found"
        : preview(part.input?.query)
    case "tool-keyboardType":
      return preview(part.input?.text)
    case "tool-keyboardPress":
      return [...(part.input?.modifiers ?? []), part.input?.key]
        .filter(Boolean)
        .join(" + ")
    case "tool-mouseClick":
    case "tool-mouseMove":
    case "tool-mouseScroll": {
      const input = part.input
      if (input?.x === undefined || input.y === undefined) return undefined
      const position = `${input.x}, ${input.y}`
      return part.type === "tool-mouseScroll"
        ? `${part.input?.direction ?? ""} · ${position}`
        : position
    }
    case "tool-mouseDrag": {
      const input = part.input
      if (
        input?.startX === undefined ||
        input.startY === undefined ||
        input.endX === undefined ||
        input.endY === undefined
      )
        return undefined
      return `${input.startX}, ${input.startY} → ${input.endX}, ${input.endY}`
    }
    case "tool-viewScreen":
    case "tool-showScreen":
      return part.state === "output-available" && !isComputerBusy(part.output)
        ? `${part.output.width} × ${part.output.height}`
        : undefined
    case "tool-readScreen":
      if (part.state !== "output-available" || isComputerBusy(part.output))
        return undefined
      return part.output.status === "read"
        ? preview(part.output.window || part.output.app)
        : "Couldn't read the window"
    case "tool-clickElement":
    case "tool-fillElement":
      return part.state === "output-available" && !isComputerBusy(part.output)
        ? preview(`${part.output.role} “${part.output.name}”`)
        : part.input?.ref
    case "tool-openOnScreen":
      return part.state === "output-available" &&
        !isComputerBusy(part.output) &&
        part.output.status !== "opening"
        ? preview(part.output.window || part.output.pageUrl || part.input?.url)
        : preview(part.input?.url)
    case "tool-saveEspnTeam":
      return part.state === "output-available" && "team" in part.output
        ? preview(part.output.team)
        : undefined
    case "tool-handoff":
      return preview(part.input?.note)
    case "tool-createTeammate":
    case "tool-createGroupChat":
      return preview(part.input?.name)
    case "tool-consultTeammate":
      return part.state === "output-available"
        ? `${part.output.name} contributed`
        : preview(part.input?.prompt)
    case "tool-delegateToTeammate":
      return preview(part.input?.prompt)
    case "tool-searchAppTools":
      return preview(part.input?.query)
    case "tool-executeAppTool":
      return preview(part.input?.summary ?? part.input?.slug)
    case "tool-getAppToolSchema":
      return preview(part.input?.slug)
    case "tool-reviewTracker":
      return preview(part.input?.sheet)
    case "tool-runApprovedAction":
      return undefined
    case "tool-requestComputerApproval":
      return preview(part.input?.summary)
    case "tool-scheduleRoutine":
      return part.state === "output-available" &&
        part.output.status === "scheduled"
        ? `${part.output.title} · ${part.output.when}${part.output.nextRunLocal ? ` · Next: ${part.output.nextRunLocal}` : ""}`
        : preview(part.input?.title)
    case "tool-updateRoutine":
      return part.state === "output-available" &&
        part.output.status === "updated"
        ? `${part.output.title} · ${part.output.enabled ? `${part.output.when}${part.output.nextRunLocal ? ` · Next: ${part.output.nextRunLocal}` : ""}` : "Paused"}`
        : undefined
    case "tool-listRoutines":
      return part.state === "output-available" && part.output.status === "ok"
        ? `${part.output.routines.length} found`
        : undefined
    case "tool-deleteRoutine":
      return undefined
  }
}

// One line for an exported transcript, with the title and summary the chat shows
export function toolCallText(part: ToolPart) {
  const failed =
    (part.state === "output-error" && !heldStep(part)) ||
    !!appToolError(part) ||
    !!routineError(part) ||
    (part.type === "tool-bash" &&
      part.state === "output-available" &&
      part.output.exitCode !== 0)
  const title = toolTitles[part.type][part.state === "output-available" ? 2 : 0]
  const summary = toolSummary(part)
  return `${title}${failed ? " (failed)" : ""}${summary ? `: ${summary}` : ""}`
}

export function ToolCall({
  part,
  onResume,
}: {
  part: ToolPart
  onResume?: (inputSeq?: number) => void
}) {
  const approval = pendingApproval(part)
  if (approval) return <ApprovalCard {...approval} onResume={onResume} />
  if (
    part.type === "tool-consultTeammate" &&
    part.state === "output-available"
  ) {
    return (
      <div data-slot="teammate-contribution" className="min-w-0 space-y-1">
        <p className="px-3 text-xs font-medium break-words text-muted-foreground">
          {part.output.name}
        </p>
        <MessageResponse className="rounded-xl bg-muted/30 px-3 py-2">
          {part.output.answer}
        </MessageResponse>
      </div>
    )
  }
  if (
    (part.type === "tool-createTeammate" ||
      part.type === "tool-createGroupChat" ||
      part.type === "tool-delegateToTeammate") &&
    part.state === "output-available"
  ) {
    return (
      <div className="flex flex-wrap items-center gap-2 py-2">
        <span className="text-sm text-muted-foreground">
          Task handed over to {part.output.name}.
        </span>
        <Button
          variant="outline"
          size="sm"
          render={
            <Link href={`/chats/${encodeURIComponent(part.output.chatId)}`} />
          }
        >
          Open chat
        </Button>
      </div>
    )
  }
  // The one tool whose result is for the reader: show it, not the call
  if (
    part.type === "tool-showScreen" &&
    part.state === "output-available" &&
    !isComputerBusy(part.output)
  ) {
    return (
      <Image
        alt="The sandbox's screen"
        base64={part.output.base64}
        className="border"
        mediaType={part.output.mediaType}
      />
    )
  }

  // The teammate's reply follows right below, so one line is enough
  if (part.type === "tool-handoff" && part.state === "output-available") {
    return (
      <p className="text-xs text-muted-foreground">
        <UsersRoundIcon
          aria-hidden="true"
          className="mr-1.5 inline-block size-3.5 align-text-bottom"
        />
        Handed off to {part.output.name}
      </p>
    )
  }

  const hold = heldStep(part)
  const state = hold
    ? holdStates[hold.kind]
    : appToolError(part) ||
        routineError(part) ||
        (part.type === "tool-bash" &&
          part.state === "output-available" &&
          part.output.exitCode !== 0)
      ? "output-error"
      : part.state
  const titles = toolTitles[part.type]
  const Icon = toolIcons[part.type]
  // A held step didn't happen, so it keeps the present-tense title
  const title =
    titles[
      hold
        ? 0
        : state === "output-available"
          ? 2
          : state === "input-available"
            ? 1
            : 0
    ]

  return (
    <Tool>
      <ToolHeader
        icon={<Icon />}
        state={state}
        summary={toolSummary(part)}
        title={title}
        type={part.type}
      />
      <ToolContent>
        <ToolCallDetails part={part} />
      </ToolContent>
    </Tool>
  )
}

function ToolCallDetails({ part }: { part: ToolPart }) {
  const hold = heldStep(part)
  if (hold)
    return (
      <>
        {part.input === undefined ? null : <ToolInput input={part.input} />}
        <ToolOutput
          label="Status"
          errorText={undefined}
          output={textResult(hold.detail)}
        />
      </>
    )
  const error =
    routineError(part) ??
    appToolError(part) ??
    (part.state === "output-error"
      ? part.errorText
      : part.type === "tool-bash" &&
          part.state === "output-available" &&
          part.output.exitCode !== 0
        ? `Command exited with code ${part.output.exitCode}`
        : undefined)

  // Screenshots are for the bot's eyes and stay out of the chat
  if (part.type === "tool-viewScreen" || part.type === "tool-showScreen") {
    return (
      <ToolOutput
        errorText={error}
        output={
          part.state === "output-available" && !error ? (
            <p className="p-2.5 text-muted-foreground">
              {part.type === "tool-viewScreen"
                ? "The bot captured the desktop to see what is on screen."
                : "The bot captured a desktop screenshot to share with you."}
            </p>
          ) : error ? undefined : (
            textResult(
              part.state === "output-denied"
                ? "Screen capture was not approved."
                : part.state === "approval-requested"
                  ? "Waiting for approval to capture the desktop."
                  : "Preparing a desktop screenshot…"
            )
          )
        }
      />
    )
  }

  if (part.type === "tool-bash") {
    return (
      <>
        <ToolInput input={part.input} />
        <ToolOutput
          label="Command output"
          errorText={error}
          output={
            part.state === "output-available" &&
            !isComputerBusy(part.output) ? (
              <CodeBlock
                code={part.output.output || `Exit code ${part.output.exitCode}`}
                language="log"
              />
            ) : undefined
          }
        />
      </>
    )
  }

  return (
    <>
      {part.input === undefined ? null : <ToolInput input={part.input} />}
      <ToolOutput
        label={resultLabels[part.type]}
        errorText={error}
        output={toolResult(part)}
      />
    </>
  )
}

const resultLabels: Partial<Record<ToolPart["type"], string>> = {
  "tool-searchWeb": "Sources found",
  "tool-searchResearchTools": "Research tools",
  "tool-readWebPage": "Page content",
  "tool-readReviews": "Reviews found",
  "tool-readSocialMedia": "Social data",
  "tool-remember": "Saved memory",
  "tool-updateMemory": "Updated memory",
  "tool-forget": "Forgotten",
  "tool-recall": "Memories found",
  "tool-readFile": "File content",
  "tool-writeFile": "Saved file",
  "tool-listFiles": "Files found",
}

const routineStatusLabels: Record<string, string> = {
  started: "Started",
  completed: "Ran",
  blocked: "Waiting for you since",
  failed: "Didn't finish",
  skipped: "Skipped",
}

function routineLastRun(routine: {
  lastRunLocal?: string | null
  lastStatus?: string | null
}) {
  const label =
    (routine.lastStatus && routineStatusLabels[routine.lastStatus]) ??
    "Last ran"
  return `${label} ${routine.lastRunLocal}`
}

function reviewCountLine(output: {
  fetched: number
  matching: number
  returned: number
  truncated: boolean
}) {
  const filtered =
    output.matching === output.fetched
      ? `${output.fetched} reviews`
      : `${output.matching} of ${output.fetched} reviews matched`
  return output.returned < output.matching
    ? `${filtered}, showing ${output.returned}.`
    : `${filtered}.`
}

// Review records keep the provider's field names; show the likeliest text
function reviewText(review: unknown) {
  if (!review || typeof review !== "object") return String(review)
  const fields = review as Record<string, unknown>
  const text = ["title", "snippet", "text", "content", "body", "review"]
    .map((key) => fields[key])
    .filter((value): value is string => typeof value === "string")
    .join(" · ")
  return text || JSON.stringify(review)
}

const socialLabels: Record<SocialParser, string> = {
  "instagram-profile": "an Instagram profile",
  "instagram-post": "an Instagram post",
  "instagram-feed": "an Instagram feed",
  "tiktok-profile": "a TikTok profile",
  "tiktok-video": "a TikTok video",
  "tiktok-feed": "TikTok videos",
  "tiktok-comments": "TikTok comments",
  "tiktok-user-search": "TikTok accounts",
}

function textResult(text: string) {
  return <p className="p-2.5 break-words whitespace-pre-wrap">{text}</p>
}

function toolResult(part: ToolPart) {
  if (part.state !== "output-available" || isComputerBusy(part.output))
    return undefined

  // Text results should be readable, rather than one escaped JSON string.
  switch (part.type) {
    case "tool-searchResearchTools":
      return textResult(
        part.output.tools.map(({ name }) => name).join(", ") ||
          "No matching research tools."
      )
    case "tool-searchWeb":
      if (part.output.status === "failed") return undefined
      return part.output.results.length ? (
        <ul className="space-y-3 p-2.5">
          {part.output.results.map((result, index) => (
            <li key={`${result.url}:${index}`} className="space-y-1">
              <a
                href={result.url}
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium break-words underline underline-offset-4"
              >
                {result.title || result.url}
              </a>
              {result.publishedDate && (
                <p className="text-xs text-muted-foreground">
                  {result.publishedDate}
                </p>
              )}
              <p className="break-words whitespace-pre-wrap">
                {result.content}
              </p>
              {result.truncated && (
                <p className="text-xs text-muted-foreground">
                  Excerpt shortened.
                </p>
              )}
            </li>
          ))}
        </ul>
      ) : (
        textResult("No matching sources found.")
      )
    case "tool-readWebPage":
      if (part.output.status === "failed") return undefined
      return (
        <div className="space-y-2 p-2.5">
          <a
            href={part.output.url}
            target="_blank"
            rel="noopener noreferrer"
            className="break-all underline underline-offset-4"
          >
            {part.output.url}
          </a>
          {part.output.excerptsOnly && (
            <p className="text-xs text-muted-foreground">
              Relevant excerpts from this page.
            </p>
          )}
          <p className="break-words whitespace-pre-wrap">
            {part.output.content}
          </p>
          {part.output.truncated && (
            <p className="text-xs text-muted-foreground">
              Page content shortened.
            </p>
          )}
        </div>
      )
    case "tool-readReviews":
      if (part.output.status === "failed") return undefined
      return (
        <div className="space-y-2 p-2.5">
          <p className="text-xs text-muted-foreground">
            {reviewCountLine(part.output)}
          </p>
          {part.output.reviews.length ? (
            <ul className="space-y-2">
              {part.output.reviews.map((review, index) => (
                <li key={index} className="space-y-0.5">
                  {reviewRating(review) !== undefined && (
                    <p className="text-xs text-muted-foreground">
                      {reviewRating(review)} stars
                    </p>
                  )}
                  <p className="break-words whitespace-pre-wrap">
                    {reviewText(review)}
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <p>No reviews matched.</p>
          )}
        </div>
      )
    case "tool-readSocialMedia":
      if (part.output.status === "failed") return undefined
      return textResult(
        `Read ${socialLabels[part.output.parser]} from ${part.output.url}${part.output.truncated ? ", shortened" : ""}.`
      )
    case "tool-readFile":
      return part.output.content
    case "tool-recall":
      return textResult(
        part.output.memories
          .map((memory) => `- ${memory.content}`)
          .join("\n") || "No matching memories."
      )
    case "tool-remember":
    case "tool-updateMemory":
      return textResult(part.output.remembered)
    case "tool-forget":
      return textResult(part.output.forgotten)
    case "tool-writeFile":
      return textResult(
        `Saved ${part.output.bytes} bytes to ${part.output.path}.`
      )
    case "tool-listFiles":
      return part.output.files.length ? (
        <ul className="space-y-1 p-2.5">
          {part.output.files.map((file) => (
            <li key={file.name} className="flex items-start gap-2">
              <span className="min-w-0 flex-1 break-all">{file.name}</span>
              <span className="shrink-0 text-muted-foreground">
                {file.isDir ? "Folder" : `${file.size} B`}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        textResult("This folder is empty.")
      )
    case "tool-scheduleRoutine":
      return part.output.status === "scheduled"
        ? textResult(
            `Scheduled: ${part.output.title} — ${part.output.when}.${part.output.nextRunLocal ? `\nNext: ${part.output.nextRunLocal}` : ""}`
          )
        : undefined
    case "tool-updateRoutine":
      return part.output.status === "updated"
        ? textResult(
            `Updated: ${part.output.title} — ${part.output.enabled ? part.output.when : "paused"}.${part.output.enabled && part.output.nextRunLocal ? `\nNext: ${part.output.nextRunLocal}` : ""}`
          )
        : undefined
    case "tool-listRoutines":
      if (part.output.status !== "ok") return undefined
      return part.output.routines.length ? (
        <ul className="space-y-2 p-2.5">
          {part.output.routines.map((routine) => (
            <li key={routine.routineId} className="space-y-0.5">
              <p className="font-medium break-words">{routine.title}</p>
              <p className="text-xs text-muted-foreground">
                {routine.when}
                {routine.enabled
                  ? routine.nextRunLocal
                    ? ` · Next: ${routine.nextRunLocal}`
                    : ""
                  : " · Paused"}
              </p>
              {routine.lastRunLocal && (
                <p className="text-xs text-muted-foreground">
                  {routineLastRun(routine)}
                </p>
              )}
            </li>
          ))}
        </ul>
      ) : (
        textResult("No routines yet.")
      )
    case "tool-keyboardType":
      return textResult(`Typed ${part.output.typed} characters.`)
    case "tool-keyboardPress":
      return textResult(
        `Pressed ${[...part.output.modifiers, part.output.key].join(" + ")}.`
      )
    case "tool-mouseClick":
      return textResult(`Clicked at ${part.output.x}, ${part.output.y}.`)
    // What the bot read stays its own, like viewScreen's screenshot
    case "tool-readScreen":
      return textResult(
        part.output.status === "read"
          ? `Read ${part.output.elements} controls on the screen.`
          : part.output.message
      )
    case "tool-clickElement":
      return textResult(
        `Clicked ${part.output.role} “${part.output.name}” at ${part.output.x}, ${part.output.y}.`
      )
    case "tool-fillElement":
      return textResult(
        `Typed ${part.output.typed} characters into ${part.output.role} “${part.output.name}”.`
      )
    case "tool-openOnScreen":
      return textResult(
        part.output.status === "opening"
          ? part.output.message
          : `Opened ${part.output.pageUrl ?? part.output.url}${part.output.restarted ? " after restarting the browser" : ""}.`
      )
    case "tool-saveEspnTeam":
      return textResult(part.output.message)
    case "tool-mouseMove":
      return textResult(
        `Moved the pointer to ${part.output.x}, ${part.output.y}.`
      )
    case "tool-mouseDrag":
      return textResult(`Dragged to ${part.output.x}, ${part.output.y}.`)
    case "tool-mouseScroll":
      return textResult(
        `Scrolled ${part.output.direction} ${part.output.amount} steps at ${part.output.x}, ${part.output.y}.`
      )
    default:
      return part.output
  }
}
