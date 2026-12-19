import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import type { ConnectorApp } from "@/lib/composio"
import { cn } from "cn"

// Reuse the landing page's SVGL marks (including GitLab). Airtable,
// Docs, HubSpot, Jira and QuickBooks come from logos.composio.dev/api/<slug>.
// Private profile answers contain toolkit names and slugs, never image URLs.
const localMarks = new Map(
  [
    "airtable",
    "asana",
    "discord",
    "dropbox",
    "github",
    "gitlab",
    "gmail",
    "google-calendar",
    "googledocs",
    "google-drive",
    "google-sheets",
    "hubspot",
    "jira",
    "linear",
    "notion",
    "outlook",
    "quickbooks",
    "salesforce",
    "slack",
    "stripe",
    "todoist",
    "zoom",
  ].map((name) => [name.replaceAll("-", ""), `/landing/bot/apps/${name}.svg`])
)

export function ConnectorLogo({
  app,
  className,
}: {
  app: Pick<ConnectorApp, "slug" | "name" | "logo">
  className?: string
}) {
  const local = localMarks.get(app.slug.replace(/[-_]/g, ""))
  const src =
    local ??
    (app.logo ||
      `https://logos.composio.dev/api/${encodeURIComponent(app.slug)}`)
  return (
    <Avatar
      aria-hidden="true"
      className={cn("size-9 rounded-sm after:hidden", className)}
    >
      <AvatarImage
        src={src}
        alt=""
        className={cn(
          "rounded-none object-contain",
          app.slug === "github" && "invert dark:invert-0"
        )}
      />
      <AvatarFallback className="rounded-sm text-xs">
        {app.name.slice(0, 2)}
      </AvatarFallback>
    </Avatar>
  )
}
