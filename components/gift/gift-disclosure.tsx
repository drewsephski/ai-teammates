import { useRef, type MouseEvent, type ReactNode } from "react"
import {
  animate,
  useReducedMotion,
  type AnimationPlaybackControls,
} from "motion/react"

// Native details keep find-in-page, keyboard and screen reader support. Where
// motion is allowed, the body eases to its measured height instead of
// snapping. Under reduced motion it keeps the native toggle.
export function GiftDisclosure({
  summary,
  children,
}: {
  summary: ReactNode
  children: ReactNode
}) {
  const reduce = useReducedMotion()
  const details = useRef<HTMLDetailsElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const running = useRef<AnimationPlaybackControls | null>(null)

  function toggle(event: MouseEvent) {
    const element = details.current
    const content = body.current
    if (reduce || !element || !content) return
    event.preventDefault()
    const closing = element.open && element.dataset.closing !== "true"
    // Start from wherever an interrupted animation left the body.
    const from = element.open ? content.getBoundingClientRect().height : 0
    running.current?.stop()
    element.open = true
    const to = closing ? 0 : content.scrollHeight
    if (closing) element.dataset.closing = "true"
    else delete element.dataset.closing
    content.style.overflow = "hidden"
    const animation = animate(
      content,
      {
        height: [from, to],
        opacity: closing ? [1, 0] : [from ? 1 : 0, 1],
      },
      { duration: 0.28, ease: [0.16, 1, 0.3, 1] }
    )
    running.current = animation
    void animation.then(() => {
      if (running.current !== animation) return
      running.current = null
      content.style.overflow = ""
      content.style.height = ""
      content.style.opacity = ""
      if (closing) {
        element.open = false
        delete element.dataset.closing
      }
    })
  }

  return (
    <details ref={details}>
      <summary onClick={toggle}>{summary}</summary>
      <div ref={body}>{children}</div>
    </details>
  )
}
