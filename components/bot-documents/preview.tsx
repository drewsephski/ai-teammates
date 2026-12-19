import { createContext, useContext } from "react"
import {
  MessageResponse,
  type MessageResponseProps,
} from "@/components/ai-elements/message"

type Preview = { body: string; onChange: (body: string) => void }
const Tasks = createContext<Preview | null>(null)

// Static Markdown preserves source offsets. Only change the marker of the
// parsed list item, even when two tasks have the same label or code precedes it.
const components: NonNullable<MessageResponseProps["components"]> = {
  input: () => null,
  li: function ListItem({ node, children, ...props }) {
    const tasks = useContext(Tasks)
    const offset = node?.position?.start.offset
    if (!tasks || offset == null) return <li {...props}>{children}</li>
    const { body, onChange } = tasks
    const marker = /^(?:[-*+]|\d+[.)])\s+\[([ xX])\](?=\s|$)/.exec(
      body.slice(offset)
    )
    if (!marker) return <li {...props}>{children}</li>
    const index = offset + marker[0].length - 2
    const label = body
      .slice(index + 2)
      .split("\n", 1)[0]
      .trim()
    return (
      <li {...props} className="list-none">
        <input
          type="checkbox"
          className="mr-1.5 -ml-5 accent-foreground"
          aria-label={label || "Task"}
          checked={marker[1] !== " "}
          onChange={(event) =>
            onChange(
              body.slice(0, index) +
                (event.target.checked ? "x" : " ") +
                body.slice(index + 1)
            )
          }
        />
        {children}
      </li>
    )
  },
}

export function DocumentPreview({ body, onChange }: Preview) {
  return (
    <div className="min-h-0 flex-1 overflow-auto px-1 py-2 text-sm leading-relaxed wrap-anywhere">
      <Tasks value={{ body, onChange }}>
        {body ? (
          <MessageResponse
            mode="static"
            skipHtml
            components={components}
            className="h-auto [&_h1]:text-xl [&_h2]:text-lg [&_h3]:text-base"
          >
            {body}
          </MessageResponse>
        ) : (
          <p className="text-muted-foreground">Nothing to preview yet.</p>
        )}
      </Tasks>
    </div>
  )
}
