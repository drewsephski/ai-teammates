import {
  disconnectChatGPTPlan,
  listChatGPTModels,
  saveChatGPTPreference,
} from "@/actions/chatgpt"
import {
  ChatGPTPreferences,
  ConnectChatGPT,
} from "@/components/chatgpt-preferences"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import type { ChatGPTStatus } from "@/lib/chatgpt-connection"

export function ChatGPTPlanCard({
  status,
  returned,
}: {
  status: ChatGPTStatus
  returned: boolean
}) {
  const canConnect =
    status.available && (!status.connected || status.planAvailable)
  const account = status.email ?? status.name
  return (
    <Card
      id="chatgpt-plan"
      className="scroll-mt-6 rounded-2xl bg-muted/50 py-6 ring-0 [--card-spacing:1.5rem]"
    >
      <CardHeader>
        <CardTitle>ChatGPT plan</CardTitle>
        <CardDescription>
          {!status.available
            ? "ChatGPT connections are currently unavailable."
            : !status.planAvailable
              ? "You can link ChatGPT for sign-in. Plan access is currently unavailable."
              : "Use an eligible ChatGPT plan for replies. Web searches, dictation and other Krafty features still count toward their usual limits."}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 text-sm">
        {status.connected && (
          <p role="status" className="wrap-anywhere">
            {account
              ? `ChatGPT linked to ${account}. `
              : "ChatGPT account linked. "}
            {status.enabled
              ? status.authorized
                ? "Replies use your ChatGPT plan."
                : "Replies are paused until you reconnect or switch to Krafty AI."
              : "Replies use Krafty AI."}
          </p>
        )}
        {returned &&
          status.connected &&
          status.planAvailable &&
          !status.authorized && (
            <p role="alert">
              ChatGPT didn’t grant plan access. You can still sign in with
              ChatGPT.
            </p>
          )}
        {(status.authorized || status.enabled || status.hasCredentials) && (
          <ChatGPTPreferences
            status={status}
            listAction={listChatGPTModels}
            saveAction={saveChatGPTPreference}
            disconnectAction={disconnectChatGPTPlan}
          />
        )}
        {canConnect && (
          <ConnectChatGPT
            authorized={status.authorized}
            label={
              status.needsReconnect || status.authorized
                ? status.enabled
                  ? "Reconnect ChatGPT"
                  : "Reconnect and use ChatGPT"
                : status.planAvailable
                  ? "Connect ChatGPT plan"
                  : "Link ChatGPT for sign-in"
            }
          />
        )}
        {status.available && (
          <p className="text-muted-foreground">
            Krafty can’t read your ChatGPT history or memories.{" "}
            {status.hasCredentials &&
              "Disconnecting your plan keeps ChatGPT sign-in available. "}
            {status.connected && status.planAvailable && (
              <a
                href="https://chatgpt.com/settings/usage"
                className="underline underline-offset-4"
                target="_blank"
                rel="noopener noreferrer"
              >
                Manage usage in ChatGPT
              </a>
            )}
          </p>
        )}
      </CardContent>
    </Card>
  )
}
