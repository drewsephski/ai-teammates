import { clamp, type CharacterState } from "./character-motion"

// Gradually lose interest as the pointer moves away. The same vector drives
// the eyes and a slower lean, so the face leads the body.
export function demoGaze(
  pointer: { x: number; y: number } | null,
  bounds: { left: number; top: number; width: number; height: number }
) {
  if (!pointer || !bounds.width || !bounds.height) return { x: 0, y: 0 }
  const x = pointer.x - bounds.left - bounds.width / 2
  const y = pointer.y - bounds.top - bounds.height / 2
  const distance = Math.hypot(x, y)
  const reach = Math.max(160, bounds.width * 5)
  const attention = clamp(2 - (2 * distance) / reach, 0, 1)
  const strength = attention / Math.max(distance, bounds.width * 0.75)
  return { x: 26 * x * strength, y: 20 * y * strength }
}

export function demoBodyTargets(
  state: CharacterState,
  seconds: number,
  stateSeconds: number,
  gaze: { x: number; y: number }
) {
  const breath = Math.sin(seconds * 2.4)
  const lean = gaze.x / 26
  const pose = {
    rotation: 8 * lean + 3 * breath,
    x: 12 * lean,
    y: gaze.y * 0.45 + 7 * breath,
    scaleY: 1 - 0.028 * breath,
  }

  if (state === "playful") {
    pose.rotation +=
      12 * Math.cos(stateSeconds * 5) * Math.exp(-stateSeconds) - 5
    pose.y -= 18
    pose.scaleY += 0.08
  } else if (state === "happy" || state === "celebrate") {
    // Land after one jump, with a smaller rebound on a deliberate tap.
    const hop = Math.sin(Math.PI * clamp(stateSeconds / 0.44, 0, 1))
    const rebound = Math.sin(
      Math.PI * clamp((stateSeconds - 0.44) / 0.28, 0, 1)
    )
    pose.y -= state === "celebrate" ? 51 * hop + 23 * rebound : 34 * hop
    pose.rotation += 17 * hop - 9 * rebound
    pose.scaleY += 0.14 * hop - 0.1 * rebound
  } else if (state === "thinking") {
    pose.rotation -= 14
    pose.y -= 10
  } else if (state === "working") {
    const beat = Math.sin(stateSeconds * 14)
    pose.rotation += 11 * beat
    pose.y += 13 * beat
    pose.scaleY -= 0.09 * beat
  } else if (state === "listening") {
    pose.y += 11 * Math.sin(stateSeconds * 8)
    pose.rotation += 7
  } else if (state === "curious") {
    pose.rotation += 10
    pose.y -= 6
  }
  return pose
}
