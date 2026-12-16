import "./helpers/dom"
import assert from "node:assert/strict"
import { afterEach, test } from "node:test"
import { act, cleanup, render } from "@testing-library/react"
import {
  setTooltipsDisabled,
  useTooltipsDisabled,
} from "../lib/tooltip-preference"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "../components/ui/tooltip"

afterEach(() => {
  cleanup()
  window.localStorage.clear()
})

function Preference() {
  const disabled = useTooltipsDisabled()
  return <output>{disabled ? "disabled" : "enabled"}</output>
}

test("the tooltip preference updates immediately and persists across mounts", () => {
  const view = render(<Preference />)
  assert.equal(view.getByText("enabled").textContent, "enabled")
  act(() => setTooltipsDisabled(true))
  assert.equal(view.getByText("disabled").textContent, "disabled")
  view.unmount()
  const next = render(<Preference />)
  assert.equal(next.getByText("disabled").textContent, "disabled")
  act(() => setTooltipsDisabled(false))
  assert.equal(next.getByText("enabled").textContent, "enabled")
})

test("disabled tooltips leave their trigger available", () => {
  setTooltipsDisabled(true)
  const view = render(
    <TooltipProvider>
      <Tooltip defaultOpen>
        <TooltipTrigger>Action</TooltipTrigger>
        <TooltipContent>Helpful hint</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
  assert.ok(view.getByRole("button", { name: "Action" }))
  assert.equal(view.queryByText("Helpful hint"), null)
})
