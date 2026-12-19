# ChatGPT sign-in and subscription usage

Krafty supports an optional ChatGPT identity and a separate permission to fund model replies with the user's ChatGPT plan. The sign-in and sign-up pages offer **Continue with ChatGPT** when configured. Sign-up requests plan permission when enabled. A new user who grants it starts with ChatGPT selected. Returning sign-in requests identity only, so it does not change the saved provider, overwrite tokens or restore a disconnected grant.

Existing users connect from **Usage → ChatGPT plan**. Use **Load models** to see the account’s current choices. Switching to Krafty AI keeps the connection for later. Disconnecting removes the plan credentials and keeps the sign-in identity. If a grant expires or the service becomes unavailable, users can switch to Krafty AI without calling OpenAI.

### Companion app

The sign-in screen checks `GET /api/chatgpt/status` for a public availability flag. Registration opens the website in the system browser. Users return to the app and select **Email me a sign-in code instead** with their Krafty account email. There is no automatic native session handoff. Existing users can open the focused browser view at `/usage?view=chatgpt` and should check that the displayed Krafty email matches their app account before linking.

The app refreshes Usage when it returns to the foreground. The signed-in `/api/v1/usage` summary includes provider availability, connection state, credential presence, authorization, reconnect state and selected model. The companion uses authenticated `GET`, `PUT` and `DELETE` on `/api/v1/usage/chatgpt` for the catalog, preferences and disconnect. No OpenAI tokens are sent to the app. Release the backend before the companion update.

## Hosted access and activation

OpenAI currently requires approval for paid or remotely hosted apps. Apply through the [Sign in with ChatGPT interest form](https://openai.com/form/sign-in-with-chatgpt-interest/) for **Sign in and ChatGPT plan use for AI requests**. The public dynamic-agent registration flow for open-source/local apps is not used by this hosted service.

Once OAuth apps is enabled, [register the client and submit for review](https://developers.openai.com/siwc/request-client-id). Confirm identity scopes, token-endpoint authentication method and ChatGPT plan permission with OpenAI. Test with members of the registering OpenAI Platform organization during review. Publish the approved client to allow sign-in outside that organization. Register the exact callback for each environment you intend to use.

- Production: `https://kraftybot.app/api/chatgpt/callback`
- Local development, if approved for the client: `http://localhost:3000/api/chatgpt/callback`

Configure the following server-side variables in ignored `.env.local`, Railway's `ai-teammates` service / `production`, and the Trigger.dev project's `prod` environment:

| Variable                       | Value                                                                                                                                                     |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CHATGPT_CLIENT_ID`            | The OpenAI-provisioned `oaiapp_…` client ID. Leave empty until provisioned.                                                                               |
| `CHATGPT_CLIENT_SECRET`        | Client secret for a confidential client using `client_secret_basic`; leave empty only for a provisioned public client.                                    |
| `CHATGPT_REDIRECT_URI`         | The exact registered callback for this deployment.                                                                                                        |
| `CHATGPT_TOKEN_ENCRYPTION_KEY` | A stable, cryptographically random 32-byte key encoded as 64 hexadecimal characters. Share it between the web app and workers that use the same database. |
| `CHATGPT_PLAN_USAGE_ENABLED`   | `true` only after OpenAI has approved and enabled plan usage for this client; otherwise `false`.                                                          |

The local and production callback may differ, but the deployed web app must use its own canonical origin. An invalid or incomplete configuration disables the sign-in option. Identity-only sign-in can be enabled before subscription usage. No placeholder client, existing Codex client ID, ChatGPT cookies, or private ChatGPT endpoints are accepted. Never put credentials in `NEXT_PUBLIC_` variables. Rotating the encryption key requires reconnecting affected accounts; there is no credential backfill.

The existing schema includes the connection and authorization attempt tables. Deploy the web app and Trigger.dev worker together. Leave plan usage disabled until approved.

## Authentication and credentials

Authorization uses OIDC discovery, fresh PKCE/state/nonce, an HttpOnly browser binding, and a ten-minute database transaction that is consumed atomically. State and browser bindings are hashed; the verifier and stored access/refresh tokens use AES-256-GCM with purpose/user-specific authenticated data. Verification checks JWT signature, issuer, audience, authorized party, expiry, issued-at time, and nonce. The callback enforces the authorization response's issuer when discovery advertises support.

Identity is linked by verified issuer/client/subject, never email alone. Existing users authenticate to Krafty before linking. A new verified identity can create a Clerk user; an email matching an existing account requires signing into that account first. Clerk creates a sixty-second, one-time sign-in ticket, which is transferred through an encrypted HttpOnly cookie and a same-origin POST rather than a URL. The browser receives only the Clerk completion ticket, never OpenAI credentials. Clerk's existing UI handles additional verification when required.

Refreshes are serialized with a direct-Postgres advisory lock shared by Railway and Trigger.dev. Tokens are rechecked for every inference request, including tool steps. Disconnecting clears local credentials and attempts remote refresh-token revocation, while retaining the identity mapping for sign-in. If remote revocation cannot be confirmed, the dashboard directs the user to disconnect Krafty in ChatGPT settings. OAuth routes and captured locals are redacted from Sentry events.

## Models and billing

- The selected funding provider is stored server-side. The browser cannot exempt a request from billing by changing chat metadata.
- ChatGPT selection routes chat model requests directly to OpenAI's public Responses API with the user's OAuth credential. It never routes subscription requests through the Neon gateway.
- Models come from the account-specific catalog. Users may choose a listed model; Automatic uses the first visible model in OpenAI's ordering.
- Each request sets `store: false`, `stream: true`, sends its conversation history, uses developer instructions, and groups application tools in the `krafty` namespace. Unsupported preview parameters are removed at the transport boundary.
- A request must reach `response.completed`. Usage-limit errors after HTTP 200, incomplete responses, and interrupted streams are failures.
- Subscription-backed **model** calls do not invoke Krafty's model pricing or add model charges to the AI ledger. They can run with zero remaining Krafty AI credit, including bot setup and delegated work within the user's existing plan entitlements.
- Web searches, dictation, computer safety checks and follow-up suggestions still use Krafty's AI allowance. Cloud-computer time, teammate counts, connected-app limits, and other plan features retain their existing enforcement.
- ChatGPT's own subscription and per-app limits apply. There is no automatic fallback to app-funded models after a ChatGPT failure, expired grant, or revoked permission. Users explicitly choose Krafty AI in Usage. Ordinary sign-in preserves their saved funding choice.

Connecting grants no access to the user's ChatGPT conversation history or memories. The Usage page links to [ChatGPT usage settings](https://chatgpt.com/settings/usage).

## Verification

```sh
pnpm typecheck
pnpm exec tsx --test tests/chatgpt*.test.ts tests/chatgpt*.test.tsx tests/model-tool-replay.test.ts tests/billing-policy.test.ts
pnpm test
```

The offline tests exercise account creation, consent, replay prevention, plan selection, catalog validation and disconnect against in-memory Postgres and mock providers.

The separate, opt-in `scripts/verify-chatgpt-auth.ts` uses real database operations, distributed locks, and signed JWT verification with fixture OpenAI/Clerk responses. It creates no provider accounts, makes no paid inference requests, and deletes its temporary rows. It checks callback replay, browser/session binding, JWT failures, concurrent refresh, encrypted persistence, account creation/linking, Clerk session handoff, model discovery, billing selection, and revocation. It is not proof of live OpenAI approval or a real user's subscription.

Once credentials are provisioned, verify a real new-user sign-up, existing-user account link, returning sign-in, selected-model reply with tool calls, token renewal, exhausted Krafty credit, declined consent, ChatGPT quota exhaustion, and disconnect. Verify that subscription model steps add no model charges to the AI ledger. Account for any separately billed features such as follow-up suggestions. Confirm mobile auth/dashboard layouts and any Clerk verification/session tasks on the deployed origin.

Official references: [quickstart](https://developers.openai.com/siwc/quickstart), [website sign-in](https://developers.openai.com/siwc/website), [subscription eligibility](https://developers.openai.com/siwc/token-sharing-open-source), [models and inference](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference), [preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations).
