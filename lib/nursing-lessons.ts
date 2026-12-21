import { zonedParts } from "@/lib/routine-policy"

// Indexed by local weekday, Sunday first. Keep each tip useful on its own,
// even when the recipient doesn't have time to answer the question.
const curriculum = [
  {
    topic: "Learning from feedback",
    tips: [
      "Ask your preceptor for one thing to keep doing and one thing to try differently next shift.",
      "If feedback feels vague, ask for an example of a moment when a different approach would have helped.",
      "Turn a suggestion into a small practice goal. Decide when you’ll try it and who can watch.",
      "Repeat feedback in your own words so your preceptor can catch a misunderstanding early.",
      "After trying a suggestion, ask the person who gave it what they noticed this time.",
      "When a shift goes well, name the habit that helped so you can repeat it on a harder day.",
      "Ask for feedback on one specific skill before you practice it. That gives your observer something concrete to watch.",
      "When two suggestions seem to conflict, ask your preceptor when each approach makes sense.",
    ],
  },
  {
    topic: "Handoffs",
    tips: [
      "Close a handoff by asking the next nurse to summarize the next step. Listen for anything that needs clarifying.",
      "At handoff, pair each unfinished task with a person and a time. Check that the next nurse agrees on who owns it.",
      "Lead a handoff with what changed during the shift. Then add the background that makes that change meaningful.",
      "If a handoff gets interrupted, agree on where you paused and recap the last point before moving on.",
      "Separate what you observed from what you still need to confirm. Make the uncertainty clear to the next nurse.",
      "Leave a pause for questions before ending a handoff. Ask which part of the plan could use more detail.",
      "If you remember something just after handoff, get the receiving nurse’s attention and confirm they heard the update.",
      "When you’re receiving a handoff, ask what’s still pending and how you’ll know it’s been handled.",
    ],
  },
  {
    topic: "Patient communication",
    tips: [
      "Use teach-back to check your explanation. Ask the person to describe the next step in their own words.",
      "Open with “What’s on your mind today?” and give the person a moment to answer before narrowing the question.",
      "When someone seems overwhelmed, explain one idea at a time and pause to see what needs another example.",
      "If someone uses an unfamiliar term, ask what it means to them before you assume you’re talking about the same thing.",
      "Try “What questions do you have?” to make it easier for someone to bring up a concern.",
      "When a person shares a worry, reflect it back briefly and check that you understood before offering an explanation.",
      "Replace a workplace abbreviation with everyday words and check that the meaning is clear.",
      "If an explanation didn’t land, try a different example and invite the person to talk you through it again.",
    ],
  },
  {
    topic: "Interview stories",
    tips: [
      "For a behavioral interview, set the scene in one sentence and spend most of your answer on what you did and what changed.",
      "When describing teamwork in an interview, name the team’s goal and the specific part you handled.",
      "A story about a mistake should end with the habit you changed. Pick an example you can discuss without identifying anyone.",
      "For a question about conflict, describe how you learned the other person’s perspective and what you agreed to do next.",
      "When an interviewer asks about growth, connect one piece of feedback to a later moment when you applied it.",
      "Use a concrete example from school or a simulation to show how you recognized the limits of your experience and asked for help.",
      "For a prioritization question, explain the competing demands and why you chose one task first.",
      "Finish an interview story with a result you actually observed, even if it was a small change.",
    ],
  },
  {
    topic: "Teamwork",
    tips: [
      "Make a request for help specific. Name the task, say when you need it, and wait for your teammate to confirm.",
      "When offering help, name a task you can take and agree on how you’ll report back.",
      "In a team huddle, ask who owns the next step before everyone heads in different directions.",
      "If two teammates have different plans, start by naming the shared goal and clarifying what each person understood.",
      "When you’re unsure what a teammate asked for, say back what you heard and let them confirm or correct it.",
      "If your workload changes, tell the team early and identify the commitment that may need a new owner.",
      "When raising a concern, describe what you noticed and ask for a specific next step.",
      "Give a teammate useful recognition by naming what they did and how it helped the group.",
    ],
  },
  {
    topic: "Comparing units and nurse residencies",
    tips: [
      "Ask each unit how a new nurse gets feedback during orientation. Compare who gives it and how often.",
      "Ask a recruiter to walk you through a typical first week so you can compare what support looks like in practice.",
      "Compare how two units handle questions on nights or weekends. Ask who a new nurse can turn to on those shifts.",
      "Ask how preceptors are assigned and how progress is shared when a new nurse works with more than one.",
      "When comparing residency programs, ask what learning time is scheduled and how it fits around shifts.",
      "Ask each unit for an example of how it helps a new nurse who needs extra practice with a skill.",
      "If a posting promises mentorship, ask how mentors and new nurses meet after orientation ends.",
      "Compare roles using the same questions. Mark anything a recruiter hasn’t confirmed as a follow-up.",
    ],
  },
  {
    topic: "Shift organization",
    tips: [
      "At the start of a shift, identify fixed commitments and leave room to revisit your plan when things change.",
      "After an interruption, pause to check where you left off and which commitments are still open.",
      "Pick a midpoint to review unfinished work with your preceptor and flag anything that may need help.",
      "Before a break, agree with the covering teammate on what needs attention and what you’ll pick up when you return.",
      "For a task that depends on someone else, decide when you’ll check back instead of relying on memory.",
      "When a new request comes in, check how it affects earlier commitments and communicate any change in timing.",
      "Build a short end-of-shift review into your plan so unfinished tasks have a clear owner.",
      "When planning a busy shift with your preceptor, explain your first few priorities and ask what might change the order.",
    ],
  },
] as const

export function nursingLesson(at: Date, timezone: string) {
  const { year, month, day, weekday } = zonedParts(at, timezone)
  const { topic, tips } = curriculum[weekday]
  // Count local calendar weeks from a Sunday, independent of DST and retries.
  const week = Math.floor(
    (Date.UTC(year, month - 1, day) - Date.UTC(1970, 0, 4)) / (7 * 86_400_000)
  )
  const tip = tips[((week % tips.length) + tips.length) % tips.length]
  const label = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    weekday: "long",
  }).format(at)
  return { topic, tip, displayPrompt: `${label} · ${topic}\n\n${tip}` }
}

export function nursingLessonMessage(
  routine: { title: string; prompt: string; timezone: string },
  scheduledAt: Date
) {
  const { topic, displayPrompt } = nursingLesson(scheduledAt, routine.timezone)
  return {
    displayPrompt,
    text: [
      `Scheduled routine "${routine.title}". The learner already sees today’s tip above your card:`,
      displayPrompt,
      routine.prompt,
      `Test only this habit in a new fictional scenario about ${topic}. Call askUser directly with one question and exactly three short, distinct choices. Don’t repeat the tip or reveal the answer. Wait for the learner’s reply.`,
    ].join("\n\n"),
  }
}
