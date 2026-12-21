import { useRef, type MouseEvent, type ReactNode } from "react"

// Native details keep find-in-page, keyboard and screen reader support. Where
// the browser can animate, the body eases to its measured height instead of
// snapping. Without animation support it falls back to the native toggle.
export function GiftDisclosure({
  summary,
  children,
}: {
  summary: ReactNode
  children: ReactNode
}) {
  const details = useRef<HTMLDetailsElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const running = useRef<Animation | null>(null)

  function toggle(event: MouseEvent) {
    const element = details.current
    const content = body.current
    if (
      !element ||
      !content ||
      typeof content.animate !== "function" ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return
    event.preventDefault()
    const closing = element.open && element.dataset.closing !== "true"
    // Start from wherever an interrupted animation left the body.
    const from = element.open ? content.getBoundingClientRect().height : 0
    running.current?.cancel()
    element.open = true
    const to = closing ? 0 : content.scrollHeight
    if (closing) element.dataset.closing = "true"
    else delete element.dataset.closing
    content.style.overflow = "hidden"
    const animation = content.animate(
      {
        height: [`${from}px`, `${to}px`],
        opacity: closing ? [1, 0] : [from ? 1 : 0, 1],
      },
      { duration: 280, easing: "cubic-bezier(0.16, 1, 0.3, 1)" }
    )
    running.current = animation
    animation.onfinish = () => {
      running.current = null
      content.style.overflow = ""
      if (closing) {
        element.open = false
        delete element.dataset.closing
      }
    }
  }

  return (
    <details ref={details}>
      <summary onClick={toggle}>{summary}</summary>
      <div ref={body}>{children}</div>
    </details>
  )
}
