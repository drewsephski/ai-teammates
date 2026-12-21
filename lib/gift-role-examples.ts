// A sample can show the card the real app would put in the chat. Sources
// link to real pages; nothing in a sample runs, sends or books anything.
export type GiftSource = { title: string; url: string; note: string }
export type GiftFlight = {
  label: string
  detail: string
  price: string
  pick?: boolean
}
export type GiftCard =
  | { kind: "sources"; sources: GiftSource[] }
  | {
      kind: "email"
      to: string
      subject: string
      body: string
      inReplyTo?: string
    }
  | {
      kind: "computer"
      fields: string[]
      results: GiftFlight[]
      hold: string
    }

export type GiftTask = {
  label: string
  prompt: string
  reply: string
  quiz?: {
    question: string
    options: { text: string; feedback: string; correct?: boolean }[]
  }
  followUp: string
  revised: string
  card?: GiftCard
  revisedCard?: GiftCard
}

export const trip: GiftTask = {
  label: "Plan a trip",
  prompt:
    "Find the cheapest round trip from Chicago to Denver, Friday to Sunday, the second weekend in March.",
  reply:
    "I can open my computer, search a travel site and compare fares for you. I’ll stop before anything is booked.",
  followUp: "Open your computer",
  revised:
    "The cheapest nonstop is $148 round trip, leaving Friday at 7:05 am. A one-stop flight saves $19 but adds three hours. Booking waits for your approval.",
  revisedCard: {
    kind: "computer",
    fields: ["Chicago (ORD) → Denver (DEN)", "Fri – Sun · 1 adult"],
    results: [
      { label: "1 stop · 6:10 am", detail: "5h 40m", price: "$129" },
      {
        label: "Nonstop · 7:05 am",
        detail: "2h 35m",
        price: "$148",
        pick: true,
      },
      { label: "Nonstop · 5:40 pm", detail: "2h 30m", price: "$176" },
    ],
    hold: "Book the 7:05 am nonstop for $148",
  },
}

export const deal: GiftTask = {
  label: "Find a deal",
  prompt:
    "Find the best price on new Sony WH-1000XM5 headphones, including shipping.",
  reply:
    "I found the black WH-1000XM5 at three stores. Prices change daily, so open a listing for today’s total. In a real chat I compare each total with shipping and point out the lowest. The purchase stays with you.",
  card: {
    kind: "sources",
    sources: [
      {
        title: "Sony WH-1000XM5 Wireless Noise Cancelling Headphones",
        url: "https://www.bestbuy.com/product/sony-wh-1000xm5-wireless-noise-cancelling-over-the-ear-headphones-black/J7XSRH5CXG/sku/6505727",
        note: "bestbuy.com",
      },
      {
        title: "WH-1000XM5 Premium Wireless Noise Cancelling Headphones",
        url: "https://electronics.sony.com/audio/headphones/headband/p/wh1000xm5-b",
        note: "electronics.sony.com · Sony’s own store",
      },
      {
        title: "Sony WH-1000XM5 Premium Noise Cancelling Wireless Headphones",
        url: "https://www.amazon.com/dp/B09XS7JWHH",
        note: "amazon.com",
      },
    ],
  },
  followUp: "Track the price daily",
  revised:
    "I’d check prices every morning and send you a link in chat if the total drops. I’d leave the purchase to you.",
}

export const email: GiftTask = {
  label: "Sort email",
  prompt: "Look through my unread Gmail and tell me what needs a reply today.",
  reply:
    "Maya needs a headcount for Saturday’s dinner by 4 pm. The other messages are receipts and newsletters.",
  followUp: "Draft a reply for two",
  revised:
    "Here’s a reply to Maya. Change anything you like. Nothing goes out until you press Send.",
  revisedCard: {
    kind: "email",
    to: "maya@example.com",
    subject: "Re: Saturday dinner",
    inReplyTo: "“Saturday dinner” from Maya",
    body: "Hey Maya,\n\nCount us in for Saturday. There’ll be two of us. Can we bring dessert?\n\nSee you then",
  },
}

// Match specific roles before broad terms like “research” and “planning”.
export const roleExamples: [RegExp, GiftTask][] = [
  [
    /\b(fishing|angler|angling)\b/i,
    {
      label: "Plan a fishing trip",
      prompt: "What should I check before a Saturday morning fishing trip?",
      reply:
        "Check the local forecast, access hours and current fishing rules on Friday. Pick a sheltered bank as a backup if the wind changes.",
      followUp: "Make a packing list",
      revised:
        "Pack your license, rod, tackle, pliers, water and a rain layer. Add a life jacket for the boat and a spare spool of line.",
    },
  ],
  [
    /\bfantasy football\b/i,
    {
      label: "Check my lineup",
      prompt: "Help me choose between two flex players for Sunday.",
      reply:
        "Your receiver gets steady targets. The backup running back could get more touches, but only if the starter sits. When do they kick off?",
      followUp: "Assume I need a safe floor",
      revised:
        "I’d go with the receiver. You can count on a regular role without waiting for a late injury update.",
    },
  ],
  [
    /\b(competitor|competitive analysis|rival)\b/i,
    {
      label: "Read reviews",
      prompt:
        "Compare these reviews. “Setup was easy but support was slow.” “I waited two days for help.”",
      reply:
        "Both mention slow support. Only one mentions setup, so I’d test response time as a selling point first.",
      followUp: "Draft a survey question",
      revised:
        "“The last time you needed help, how long did it take to get an answer you could use?”",
    },
  ],
  [
    /\b(storm leads?|roofing)\b/i,
    {
      label: "Map leads",
      prompt: "How should I prioritize roof inspections after a storm?",
      reply:
        "Start with requests from homeowners, then group them by neighborhood. A hail report gives context but doesn’t establish damage.",
      followUp: "Draft a call opener",
      revised:
        "“Hi, I’m following up on your inspection request. What did you notice after the storm, and when would a visit work for you?”",
    },
  ],
  [
    /\b(video|fly-in)\b/i,
    {
      label: "Plan a video",
      prompt: "Storyboard a ten-second fly-in for a lakeside cabin.",
      reply:
        "Open over the lake for three seconds, follow the dock for four, then settle on the front porch for three.",
      followUp: "End indoors",
      revised:
        "Start at the dock, glide through the open doors and finish beside the fireplace with the lake framed in the window.",
    },
  ],
  [
    /\b(bug reproduction|qa tester)\b/i,
    {
      label: "Reproduce a bug",
      prompt: "Write a bug report for a cart that empties on refresh.",
      reply:
        "Add one item, reload, then open the cart. Expected one item. Found an empty cart.",
      followUp: "Add a control",
      revised:
        "Repeat in the same browser without refreshing. If the item stays, compare the saved cart before and after reload.",
    },
  ],
  [
    /\b(code review\w*|programming|developer)\b/i,
    {
      label: "Review code",
      prompt: "Review this JavaScript default. const count = input || 10",
      reply:
        "If zero is valid, this turns it into 10. Use input ?? 10 to default only when the value is null or undefined.",
      followUp: "Add test cases",
      revised:
        "Check that 0 stays 0 and 3 stays 3. Both null and undefined should produce 10.",
    },
  ],
  [
    /\b(account health|customer success)\b/i,
    {
      label: "Check an account",
      prompt: "Usage dropped by half before renewal. What should I ask?",
      reply:
        "Check whether the team changed or a workflow broke. Ask the account owner which part of the product they still rely on.",
      followUp: "Draft a check-in",
      revised:
        "“Hi, I noticed fewer people have been signing in lately. Has your team’s workflow changed, or is something getting in the way?”",
    },
  ],
  [
    /\b(support|triage)\b/i,
    {
      label: "Sort tickets",
      prompt:
        "Prioritize a sign-in outage, a receipt request and a feature idea.",
      reply:
        "Investigate the outage first because it blocks access. Handle the receipt next, then log the feature idea.",
      followUp: "Draft an update",
      revised:
        "“We’re investigating reports of sign-in problems. We’ll share what we learn here in 30 minutes.”",
    },
  ],
  [
    /\b(expenses?|bookkeep\w*|budget\w*)\b/i,
    {
      label: "Sort expenses",
      prompt: "Group a $40 train fare, $15 taxi and $20 lunch.",
      reply: "Travel comes to $55 and meals to $20. The total is $75.",
      followUp: "Split it two ways",
      revised:
        "Each person owes $27.50 for travel and $10 for lunch, or $37.50 each.",
    },
  ],
  [
    /\b(recruit\w*|sourcer|hiring)\b/i,
    {
      label: "Plan interviews",
      prompt: "Give me a practical interview question for a support lead.",
      reply:
        "“Tell me about a week when tickets piled up. How did you decide what to handle first?”",
      followUp: "Add a follow-up",
      revised:
        "“How did you know the backlog was under control, and what did you change to keep it from happening again?”",
    },
  ],
  [
    /\b(paid media|ad campaigns?|advertising)\b/i,
    {
      label: "Compare ads",
      prompt:
        "Ad A spent $80 for 8 signups. B spent $60 for 5. Which cost less per signup?",
      reply:
        "A cost $10 per signup and B cost $12. A was cheaper by $2 per signup.",
      followUp: "Check lead quality",
      revised:
        "Compare how many signups became customers. If A brought in one and B brought in two, the cost per customer flips to $80 versus $30.",
    },
  ],
  [
    /\b(sales|outbound|prospecting)\b/i,
    {
      label: "Find prospects",
      prompt: "Find buying signals for a scheduling tool for local gyms.",
      reply:
        "Look for gyms adding classes, opening a second site or asking members to book by phone. Check each gym’s public timetable first.",
      followUp: "Draft an opener",
      revised:
        "“Congrats on the new evening classes! How are you handling waitlists when a class fills up?”",
    },
  ],
  [
    /\b(client follow-up|follow up with clients)\b/i,
    {
      label: "Follow up",
      prompt: "Write a gentle follow-up about last week’s proposal.",
      reply:
        "“Hi, have you had a chance to look over the proposal? I’m happy to walk through any questions.”",
      followUp: "Offer two times",
      revised:
        "“Would Tuesday at 10 or Thursday at 2 work for a quick call about the proposal?”",
    },
  ],
  [
    /\bscope\b/i,
    {
      label: "Check scope",
      prompt:
        "The quote covers a landing page. The client just asked for a blog too. What changed?",
      reply:
        "The blog adds a post template and an index page. Confirm who will supply the posts before estimating.",
      followUp: "Draft a reply",
      revised:
        "“I can quote the blog separately. How many posts would you like ready for launch?”",
    },
  ],
  [
    /\bperformance investigator\b/i,
    {
      label: "Trace a drop",
      prompt: "Signups dipped after a release. Where should I look first?",
      reply:
        "Compare the share of visitors who start and finish signup before and after the release. Break it down by device.",
      followUp: "Assume only phones dropped",
      revised:
        "Try signup on a small screen. Check whether the keyboard covers the submit button, then compare form errors on mobile and desktop.",
    },
  ],
  [
    /\b(data analy\w*|analytics)\b/i,
    {
      label: "Explain a trend",
      prompt:
        "Visits doubled from 100 to 200, but orders stayed at 10. What changed?",
      reply:
        "Conversion fell from 10% to 5%. You had twice the traffic but the same number of orders.",
      followUp: "Suggest a next step",
      revised:
        "Split visits and orders by traffic source for both periods. Check which source brought the extra visitors and whether they reached checkout.",
    },
  ],
  [/\b(travel|vacation|trips?|itinerar\w*)\b/i, trip],
  [
    /\bchief of staff\b/i,
    {
      label: "Sort priorities",
      prompt:
        "I have a budget due at noon, a team update and an optional meeting. Plan my morning.",
      reply:
        "Block the first hour for the budget. Send the team update after that and ask for notes from the optional meeting.",
      followUp: "Make a shorter plan",
      revised:
        "Finish the budget first. Send a three-line update and read the meeting notes after lunch.",
    },
  ],
  [
    /\bproject coordinator\b/i,
    {
      label: "Find blockers",
      prompt:
        "Design is done. Engineering needs copy and legal hasn’t reviewed it. What’s blocking launch?",
      reply:
        "Copy approval is holding up engineering. Name a reviewer and agree on a deadline before setting the launch date.",
      followUp: "Draft a team update",
      revised:
        "“Design is ready. Can legal review the copy by noon tomorrow? Engineering can ship once it’s approved.”",
    },
  ],
  [
    /\b(project|planner|planning|calendar|schedul\w*)\b/i,
    {
      label: "Make a plan",
      prompt: "Plan a Friday launch with a draft, review and final checks.",
      reply:
        "Draft on Monday, review on Tuesday, revise on Wednesday and test on Thursday. Keep Friday morning free for launch.",
      followUp: "Allow for a late review",
      revised:
        "Book a backup reviewer for Wednesday morning. If feedback arrives late, cut optional changes and protect Thursday’s test window.",
    },
  ],

  [/\b(shopping|deals?|prices?|bargains?)\b/i, deal],
  [/\b(gmail|e-?mail|inbox)\b/i, email],
  [
    /\b(writ\w*|editor|copywriter|content)\b/i,
    {
      label: "Edit a draft",
      prompt:
        "Tighten this sentence. “We are currently in the process of reviewing your application.”",
      reply: "“We’re reviewing your application.”",
      followUp: "Make it warmer",
      revised:
        "“Thanks for applying! We’re reading your application now and will be in touch soon.”",
    },
  ],
  [
    /\b(tutor\w*|teach\w*|study|learning)\b/i,
    {
      label: "Learn a concept",
      prompt: "Explain fractions with a pizza.",
      reply:
        "Slice a pizza into eight equal pieces. Two slices are 2/8 of the pizza, which is the same as one quarter.",
      followUp: "Quiz me",
      revised:
        "You’ve eaten two slices and a friend eats two more. What fraction of the original pizza is left?",
    },
  ],
  [
    /\bresearch\w*\b/i,
    {
      label: "Verify a fact",
      prompt: "A headline says commute times fell 20%. How would you check it?",
      reply:
        "Find the original study and compare the same routes and times of day. Check whether it measured every commuter or just drivers.",
      followUp: "Give me an example",
      revised:
        "A drop from 50 to 40 minutes is 20%. If the study only measured drivers, the headline should say whose trip got faster.",
    },
  ],
]
