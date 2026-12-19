import "./helpers/dom"
import assert from "node:assert/strict"
import test from "node:test"
import { renderToStaticMarkup } from "react-dom/server"
import { LandingPricing } from "@/components/landing/pricing"
import { publicPlans } from "@/lib/marketing/site"

test("the public cards show the published limits and lead to the right signup destinations", () => {
  const container = document.createElement("div")
  container.innerHTML = renderToStaticMarkup(<LandingPricing />)
  const cards = container.querySelectorAll("article")
  assert.equal(cards.length, publicPlans.length)
  for (const [index, plan] of publicPlans.entries()) {
    const card = cards[index]
    assert.deepEqual(
      Array.from(card.querySelectorAll("li"), (item) => item.textContent),
      plan.features
    )
    const link = card.querySelector("a")!
    const url = new URL(link.getAttribute("href")!, "https://kraftybot.app")
    assert.equal(url.pathname, "/sign-up")
    assert.equal(
      url.searchParams.get("redirect_url"),
      index === 0 ? "/workspace" : "/pricing"
    )
  }
  assert.match(cards[0].textContent, /\$5 in credits each month/)
  assert.doesNotMatch(cards[1].textContent, /\$10|AI allowance|AI usage/i)
})
