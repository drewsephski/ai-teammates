import { z } from "zod"
import { botInsertSchema } from "@/db/schema"
import { answersSchema } from "@/lib/quick-setup"
import { timeZoneSchema } from "@/lib/routine-policy"

export const reviewedBotSchema = botInsertSchema
  .pick({ name: true, job: true, instructions: true })
  .required()
  .extend({
    instructions: botInsertSchema.shape.instructions.and(
      z.string().trim().min(1, "Give your bot instructions.")
    ),
  })
export type ReviewedBot = z.infer<typeof reviewedBotSchema>
export const quickSetupSchema = z.object({
  requestId: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/),
  answers: answersSchema,
  bot: reviewedBotSchema,
  timezone: timeZoneSchema,
})
export type QuickSetupInput = z.infer<typeof quickSetupSchema>
