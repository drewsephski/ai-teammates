import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { planLimits } from "../lib/billing-policy"
import {
  giftToken,
  giftUrl,
  newGiftId,
  verifyGiftToken,
} from "../lib/gift-links"
import {
  claimRefusal,
  giftBotInstructions,
  giftEndsAt,
  giftFormFields,
  giftMessages,
  giftPeriod,
  giftStatus,
  maskEmail,
  withGift,
} from "../lib/gift-policy"
import type { AccountPlan } from "../lib/plan-cache"

const secret = "s".repeat(48)
const day = 86_400_000

describe("gift links", () => {
  it("round-trips a signed token and fits an NFC tag", () => {
    const id = newGiftId()
    const token = giftToken(id, secret)
    assert.equal(verifyGiftToken(token, secret), id)
    const url = giftUrl(token)
    assert.match(url, /^https:\/\/kraftybot\.app\/gift\/gift_/)
    // NTAG213 holds 144 bytes of NDEF; leave room for the record header
    assert.ok(url.length < 100, `${url.length} characters`)
  })

  it("rejects tampered, foreign and malformed tokens", () => {
    const id = newGiftId()
    const token = giftToken(id, secret)
    const other = newGiftId()
    const [, signature] = token.split(".")
    assert.equal(verifyGiftToken(`${other}.${signature}`, secret), null)
    assert.equal(verifyGiftToken(token, "t".repeat(48)), null)
    const flipped = token.slice(0, -1) + (token.endsWith("A") ? "B" : "A")
    assert.equal(verifyGiftToken(flipped, secret), null)
    for (const bad of ["", id, `${id}.`, "gift_x.y", `${token}x`])
      assert.equal(verifyGiftToken(bad, secret), null)
  })

  it("makes unguessable, distinct ids", () => {
    const ids = new Set(Array.from({ length: 200 }, newGiftId))
    assert.equal(ids.size, 200)
  })
})

describe("gift status and periods", () => {
  const base = {
    expiresAt: new Date(10 * day),
    revokedAt: null,
    claimedBy: null,
  }

  it("reads available, expired, claimed and revoked", () => {
    assert.equal(giftStatus(base, 1 * day), "available")
    assert.equal(giftStatus(base, 10 * day), "expired")
    assert.equal(giftStatus({ ...base, claimedBy: "u" }, 20 * day), "claimed")
    assert.equal(
      giftStatus({ ...base, claimedBy: "u", revokedAt: new Date() }, day),
      "revoked"
    )
  })

  it("renews allowances monthly from the claim and stops at the end", () => {
    const claimedAt = new Date("2026-01-31T12:00:00Z")
    const endsAt = giftEndsAt(claimedAt, 3)
    assert.equal(endsAt.toISOString(), "2026-04-30T12:00:00.000Z")
    const first = giftPeriod(claimedAt, endsAt, Date.parse("2026-02-10"))
    assert.equal(first.start.toISOString(), claimedAt.toISOString())
    assert.equal(first.end.toISOString(), "2026-02-28T12:00:00.000Z")
    const last = giftPeriod(claimedAt, endsAt, Date.parse("2026-04-29"))
    assert.equal(last.start.toISOString(), "2026-03-31T12:00:00.000Z")
    assert.equal(last.end.toISOString(), endsAt.toISOString())
  })
})

describe("withGift", () => {
  const free: AccountPlan = {
    tier: "free",
    period: { start: new Date(0), end: new Date(30 * day) },
    limits: planLimits.free,
  }
  const gift = {
    id: "gift_1",
    senderName: "Drew",
    claimedAt: new Date(1 * day),
    endsAt: new Date(60 * day),
    aiAllowance: 25_000_000,
    sandboxAllowance: 3600,
  }

  it("gives Pro with the gift's allowances while it runs", () => {
    const plan = withGift(free, gift, 5 * day)
    assert.equal(plan.tier, "paid")
    assert.equal(plan.limits.ai, 25_000_000)
    assert.equal(plan.limits.sandbox, 3600)
    assert.equal(plan.limits.bots, planLimits.paid.bots)
    assert.equal(plan.limits.apps, Infinity)
    assert.equal(plan.gift?.from, "Drew")
    assert.equal(plan.period.start?.getTime(), gift.claimedAt.getTime())
  })

  it("leaves a paid Clerk plan alone and lapses to free when it ends", () => {
    const paid: AccountPlan = { ...free, tier: "paid", limits: planLimits.paid }
    assert.equal(withGift(paid, gift, 5 * day), paid)
    assert.equal(withGift(free, gift, 60 * day), free)
    assert.equal(withGift(free, null, 5 * day), free)
  })
})

describe("claimRefusal", () => {
  const gift = {
    expiresAt: new Date(10 * day),
    revokedAt: null,
    claimedBy: null,
    recipientEmail: null,
  }
  const claimer = {
    userId: "user_a",
    verifiedEmails: ["a@example.com"],
    plan: { tier: "free" as const },
  }

  it("lets a free account claim a live gift", () => {
    assert.equal(claimRefusal(gift, claimer, day), null)
  })

  it("refuses expired, revoked and someone else's gifts", () => {
    assert.equal(claimRefusal(gift, claimer, 11 * day), giftMessages.expired)
    assert.equal(
      claimRefusal({ ...gift, revokedAt: new Date() }, claimer, day),
      giftMessages.revoked
    )
    assert.equal(
      claimRefusal({ ...gift, claimedBy: "user_b" }, claimer, day),
      giftMessages.claimed
    )
  })

  it("treats a repeat claim by the same account as safe to retry", () => {
    assert.equal(
      claimRefusal({ ...gift, claimedBy: "user_a" }, claimer, 30 * day),
      null
    )
  })

  it("holds a locked gift for a verified matching email", () => {
    const locked = { ...gift, recipientEmail: "maya@example.com" }
    assert.equal(claimRefusal(locked, claimer, day), giftMessages.wrongEmail)
    assert.equal(
      claimRefusal(
        locked,
        { ...claimer, verifiedEmails: ["Maya@Example.com"] },
        day
      ),
      null
    )
  })

  it("refuses accounts already on Pro or a gift", () => {
    assert.equal(
      claimRefusal(gift, { ...claimer, plan: { tier: "paid" } }, day),
      giftMessages.hasPro
    )
    assert.equal(
      claimRefusal(
        gift,
        {
          ...claimer,
          plan: {
            tier: "paid",
            gift: { id: "g", from: "x", endsAt: new Date() },
          },
        },
        day
      ),
      giftMessages.hasGift
    )
  })
})

describe("gift form fields", () => {
  it("validates months, allowances and bots", () => {
    assert.equal(giftFormFields.months.safeParse(0).success, false)
    assert.equal(giftFormFields.months.safeParse(13).success, false)
    assert.equal(giftFormFields.months.safeParse(1.5).success, false)
    assert.equal(giftFormFields.aiDollars.safeParse(0).success, false)
    assert.equal(giftFormFields.computerHours.safeParse(0).success, true)
    assert.equal(giftFormFields.recipientEmail.parse(""), "")
    assert.equal(
      giftFormFields.recipientEmail.parse(" Maya@Example.com "),
      "maya@example.com"
    )
    assert.equal(giftFormFields.recipientEmail.safeParse("nope").success, false)
    const bot = { roleId: "", name: "Scout", job: "Research", note: "" }
    const team = Array.from({ length: planLimits.paid.bots }, () => bot)
    assert.ok(giftFormFields.bots.safeParse(team).success)
    assert.equal(giftFormFields.bots.safeParse([...team, bot]).success, false)
  })

  it("adds the giver's note to a bot's instructions", () => {
    assert.equal(giftBotInstructions(null, "", "Maya"), null)
    const text = giftBotInstructions(
      "Be brief.",
      "Loves trail running.",
      "Maya"
    )
    assert.match(text ?? "", /^Be brief\.\n\nMaya received you as a gift\./)
    assert.ok(
      (giftBotInstructions("x".repeat(5000), "", "M") ?? "").length <= 4000
    )
  })

  it("masks a locked email", () => {
    assert.equal(maskEmail("maya@example.com"), "m••••@example.com")
  })
})
