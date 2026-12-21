import {
  advanceAvatarFrames,
  avatarFrameCount,
  setAvatarReducedMotion,
  setAvatarsVisible,
} from "./helpers/avatar-motion"
import "./helpers/css.mjs"
import assert from "node:assert/strict"
import { afterEach, test } from "node:test"
import { act, cleanup, fireEvent, render } from "@testing-library/react"
import { demoAgents } from "../components/landing/bot/chat-demo-data"
import { demoGaze } from "../components/landing/bot/demo-avatar-motion"

const { DemoAvatar } =
  await import("../components/landing/bot/chat-demo-avatar")

afterEach(() => {
  cleanup()
  setAvatarReducedMotion(false)
})

test("demo gaze follows nearby pointers and fades back to neutral", () => {
  const bounds = { left: 24, top: 24, width: 32, height: 32 }
  const look = (x: number, y = 40) => demoGaze({ x, y }, bounds)
  assert.equal(look(40).x, 0)
  assert.ok(look(0).x < 0 && look(90).x > 0)
  assert.ok(look(40, 15).y < 0 && look(40, 100).y > 0)
  assert.ok(look(160).x > 0 && look(160).x < look(90).x)
  assert.deepEqual(look(250), demoGaze(null, bounds))
})

test("an existing control triggers one hop and burst even after a long idle", () => {
  const view = render(
    <button type="button">
      <DemoAvatar agent={demoAgents[0]} />
      Open
    </button>
  )
  const svg = view.container.querySelector("svg")!
  const body = svg.querySelector("path[id]")!.parentElement!
  const y = () =>
    Number(body.getAttribute("transform")!.split(" ")[1].split(")")[0])
  const particles = svg.querySelector("g")!
  act(() => advanceAvatarFrames(0, 1600))
  const resting = y()
  fireEvent.click(view.getByText("Open"))
  act(() => advanceAvatarFrames(1616, 272))
  assert.equal(svg.dataset.state, "celebrate")
  assert.ok(y() < resting - 20)
  assert.ok(particles.childElementCount > 0)
  act(() => advanceAvatarFrames(1904, 900))
  assert.equal(particles.childElementCount, 0)
  assert.ok(Math.abs(y() - resting) < 16)
})

test("a group shares a clock, pauses offscreen and stays still on reduced motion", () => {
  const group = demoAgents.find((agent) => agent.group)!
  const view = render(<DemoAvatar agent={group} />)
  const faces = [...view.container.querySelectorAll("svg")]
  assert.equal(faces.length, 3)
  assert.equal(avatarFrameCount(), 1)
  act(() => setAvatarsVisible(false))
  assert.equal(avatarFrameCount(), 0)
  act(() => setAvatarsVisible(true))
  assert.equal(avatarFrameCount(), 1)
  act(() => setAvatarReducedMotion(true))
  fireEvent.click(faces[0])
  assert.ok(faces.every((face) => face.dataset.state === "celebrate"))
  assert.equal(avatarFrameCount(), 0)
  assert.ok(faces.every((face) => !face.querySelector("g")!.childElementCount))
  view.unmount()
  act(() => setAvatarReducedMotion(false))
  assert.equal(avatarFrameCount(), 0)
})
