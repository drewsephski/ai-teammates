import { withSentryConfig } from "@sentry/nextjs/config"
import type { NextConfig } from "next"

const nextConfig: NextConfig = {
  devIndicators: false,
  experimental: {
    serverActions: { bodySizeLimit: "6mb" },
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          // The proxy adds the nonce-based script policy to page responses.
          // Keep these protections on assets, redirects and API responses too.
          {
            key: "Content-Security-Policy",
            value: "base-uri 'self'; object-src 'none'; frame-ancestors 'none'",
          },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          // Chat dictation needs the microphone on this origin.
          {
            key: "Permissions-Policy",
            value:
              "camera=(), microphone=(self), geolocation=(), payment=(self)",
          },
          ...(process.env.NODE_ENV === "production"
            ? [
                {
                  key: "Strict-Transport-Security",
                  // Limit HSTS to this HTTPS host; do not preload subdomains.
                  value: "max-age=31536000",
                },
              ]
            : []),
        ],
      },
      {
        source: "/:path(gift|admin)/:rest*",
        headers: [
          { key: "Cache-Control", value: "private, no-store" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
      {
        // Discovery for agents that read headers before the page
        // (lib/marketing/agent-discovery.ts).
        source: "/",
        headers: [
          {
            key: "Link",
            value: [
              '</.well-known/ard.json>; rel="ard"; type="application/json"',
              '</index.md>; rel="alternate"; type="text/markdown"',
              '</llms.txt>; rel="describedby"; type="text/plain"',
            ].join(", "),
          },
        ],
      },
      {
        // Brand assets are versioned in the filename (krafty-social-v1.jpg), so
        // they can be cached for a year.
        source: "/brand/:asset(krafty-social-v1.jpg|krafty-icon-v1.png)",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
        ],
      },
      {
        source:
          "/:path(sign-in|sign-up|workspace|usage|memory|activity|chats|pricing|auth|api)/:rest*",
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }],
      },
    ]
  },
}

export default withSentryConfig(nextConfig, {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,

  // Uploads source maps on production builds; without it the build still succeeds.
  authToken: process.env.SENTRY_AUTH_TOKEN,

  // Railway builds have no .git to detect the commit from; locally this is unset and git HEAD is used.
  release: { name: process.env.RAILWAY_GIT_COMMIT_SHA },

  widenClientFileUpload: true,

  // Proxies browser events through the app so ad-blockers don't drop them.
  tunnelRoute: "/monitoring",

  silent: !process.env.CI,
})
