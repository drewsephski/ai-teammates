import {
  APP_CONNECTION_OPTIONS,
  appConnectionQuestion,
  type AppConnectionCard,
} from "@/lib/bot-setup-tools"
import type { ChatUIMessage } from "@/lib/sandbox-tools"

type SetupBot = { id: string; name: string; job: string }

export function firstSetupTask(bot: SetupBot) {
  return {
    id: `quick_${bot.id}`,
    displayPrompt: `Run my first task as ${bot.name} and show me the result here.`,
    text: `Run my first task now: ${bot.job}. Follow your instructions, do the work and show me the result here. Ask for missing access or details only if needed. Do not schedule another routine.`,
  }
}

// Save the reviewed request alongside its questions. The first real turn is
// the verified connection callback (or the person's reply), not a model call
// guessing which apps were chosen from the editable bot instructions.
export function setupOpening(bot: SetupBot, cards: AppConnectionCard[]) {
  if (!cards.length) return
  const task = firstSetupTask(bot)
  const questions = cards.map((card, index) => {
    const { toolkit, name } = card
    const question = `Connect ${name} so I can get started.`
    const appConnection = { toolkit, name }
    return {
      type: "tool-askUser" as const,
      toolCallId: `connect_${bot.id}_${index}`,
      state: "output-available" as const,
      input: { question, options: APP_CONNECTION_OPTIONS, appConnection },
      output: appConnectionQuestion(question, [card]),
    }
  })
  const preview = questions[0].output.question
  const messages: ChatUIMessage[] = [
    {
      id: task.id,
      role: "user",
      metadata: { displayPrompt: task.displayPrompt },
      parts: [{ type: "text", text: task.text }],
    },
    {
      id: `access_${bot.id}`,
      role: "assistant",
      metadata: { botId: bot.id },
      // Both clients display the last unanswered question. Separate IDs let
      // each callback settle just its own card, in selection order.
      parts: [{ type: "step-start" }, ...questions.reverse()],
    },
  ]
  return { preview, messages }
}
