import * as Sentry from "@sentry/nextjs"

// Never send the custom job, site addresses or search terms to analytics.
type Event =
  | "setup_started"
  | "question_answered"
  | "app_catalog_opened"
  | "app_searched"
  | "app_selected"
  | "setup_skipped"
  | "app_connected"
export function trackSetup(
  event: Event,
  properties: Record<string, string | number> = {}
) {
  Sentry.logger?.info(event, properties)
}
