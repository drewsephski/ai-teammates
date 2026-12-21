import { personalGiftTask } from "./gift-personal-examples"
import { roleExamples, type GiftTask } from "./gift-role-examples"

// Use only fields already visible on the card. Samples never run a bot.
export type SampleBot = {
  name: string
  avatar: string
  job: string
  routine?: { title: string; weeks?: number }
}

const markets: GiftTask[] = [
  {
    label: "Morning brief",
    prompt:
      "Give me a two-minute morning read on AI stocks and tech funds. What should I watch?",
    reply:
      "Watch chip orders and data center spending. A big order can lift a chipmaker’s outlook, but the buyer still has to turn that spending into revenue.",
    followUp: "Focus on NVIDIA",
    revised:
      "For NVIDIA, compare data center sales with last quarter and check what management expects next. Then look at spending plans from its biggest customers.",
  },
  {
    label: "Compare funds",
    prompt: "Show me where two tech funds might overlap.",
    reply:
      "Suppose one fund holds 10% in a chipmaker and the other holds 6%. Splitting your money evenly puts 8% of the total in that one company.",
    followUp: "Use $1,000",
    revised:
      "Of the $500 in each fund, $50 in the first and $30 in the second would be in that chipmaker. That’s $80 of your $1,000.",
  },
  {
    label: "Read earnings",
    prompt: "How can sales rise while a stock falls after earnings?",
    reply:
      "Investors may have expected faster growth. They may also be reacting to next quarter’s forecast or the cost of making those sales.",
    followUp: "Show the math",
    revised:
      "Imagine sales grew from $100 million to $115 million. That’s 15% growth, but if investors expected $120 million, sales still fell $5 million short.",
  },
]

const campus = {
  content: {
    label: "Draft a post",
    prompt:
      "Write a campus post inviting first-year students to a club fair on Friday.",
    reply:
      "Still looking for your people? Drop by the club fair this Friday. Meet three clubs, ask about their next event, and bring a friend if you like.",
    followUp: "Make it a poll",
    revised:
      "What’s your first stop at Friday’s club fair? 🎨 Arts, ⚽ Sports, or 🤝 Volunteering? Vote and we’ll share a club to check out.",
  },
  growth: {
    label: "Test an idea",
    prompt:
      "Design a one-week test to get more students to join our campus community.",
    reply:
      "Split students randomly between two invitations. One leads with meeting people, the other with finding events. Keep the signup page and send time the same.",
    followUp: "Pick a metric",
    revised:
      "Compare completed signups per 100 invitations after seven days. If one gets 12 signups and the other gets 8, that’s four more students per 100 invites.",
  },
  outreach: {
    label: "Find partners",
    prompt: "Which campus partners could help us reach new students?",
    reply:
      "Start with orientation leaders and residence hall councils. Both meet new students early and can introduce your community at an event they already run.",
    followUp: "Draft an intro",
    revised:
      "Hi! Could we join your next hall meeting for five minutes? We’d love to show new residents how to find campus events and meet people who share their interests.",
  },
} satisfies Record<string, GiftTask>

function roleTasks({ job, routine }: SampleBot): GiftTask[] {
  const topic = routine ? `${routine.title} ${job}` : job
  if (/\b(stocks?|tech funds?|market brief|equities|earnings)\b/i.test(topic))
    return markets
  if (/\b(campus|college|university)\b/i.test(topic)) {
    if (/\b(partnerships?|partners?|outreach)\b/i.test(topic))
      return [campus.outreach]
    if (/\b(growth|experiments?|audiences?)\b/i.test(topic))
      return [campus.growth]
    if (/\b(content|posts?|social media)\b/i.test(topic))
      return [campus.content]
  }
  if (
    routine?.weeks ||
    /\b(discussion|weekly question|family stories)\b/i.test(topic)
  ) {
    return [
      {
        label: /\bfamily debate\b/i.test(job)
          ? "Family debate"
          : "Start a conversation",
        prompt: `Give me a conversation starter for “${routine?.title ?? job}”.`,
        reply:
          "What’s one small thing someone did for you this week that you still remember?",
        followUp: "Go a little deeper",
        revised:
          "What made that moment stand out, and how could you offer someone else the same kindness this week?",
      },
    ]
  }
  const match = roleExamples.find(([pattern]) => pattern.test(topic))
  return match ? [match[1]] : []
}

function introduction({ name, job, routine }: SampleBot): GiftTask {
  const subject = routine?.title ?? job
  return {
    label: "Get started",
    prompt: `${name}, help me get started with “${subject}”. Ask me one question at a time.`,
    reply: `For “${subject}”, what would you like to have in hand by the end of our first chat?`,
    followUp: "Give me a quick checklist",
    revised: `Let’s make a first pass at “${subject}”. Pick one outcome, share an example you like, and tell me how much time you have. I’ll turn that into a short plan.`,
  }
}

function tasksFor(bot: SampleBot, solo: boolean) {
  // Specific jobs take priority over shared routines and broad keywords.
  const personal = personalGiftTask(bot.job)
  if (personal) return [personal]

  const matches = roleTasks(bot)
  if (!solo) return [matches[0] ?? introduction(bot)]
  return matches.length > 1 ? matches : [...matches, introduction(bot)]
}

// Offer extra choices for a solo bot. On teams keep every bot within reach.
export function giftExamples(bots: SampleBot[]) {
  return bots.flatMap((bot) =>
    tasksFor(bot, bots.length === 1).map((task) => ({
      ...task,
      name: bot.name,
      avatar: bot.avatar,
    }))
  )
}
