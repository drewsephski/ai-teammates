"use client"

import {
  frequencies,
  jobs,
  roles,
  styles,
  type SetupAnswers,
} from "@/lib/quick-setup"
import { Field, FieldLabel, FieldError } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Questionnaire,
  QuestionnaireItem,
  QuestionnaireChoice,
  QuestionnaireChoices,
  QuestionnaireTitle,
} from "@/components/ui/questionnaire"

export const questions = {
  job: "What do you want to hand off first?",
  role: "What best describes you?",
  apps: "Which apps should it use?",
  frequency: "How often should it run?",
  style: "How do you like results?",
  review: "Review your bot",
}
const choices = {
  job: jobs,
  role: roles,
  frequency: frequencies,
  style: styles,
}
export type Step = keyof typeof questions

export function SetupQuestion({
  step,
  answers,
  next,
  customValid,
  update,
}: {
  step: keyof typeof choices
  answers: SetupAnswers
  next: () => void
  customValid: boolean
  update: (answers: SetupAnswers) => void
}) {
  return (
    <Questionnaire
      onSubmit={(e) => {
        e.preventDefault()
        next()
      }}
    >
      <QuestionnaireItem name={step}>
        <QuestionnaireTitle className="sr-only">
          {questions[step]}
        </QuestionnaireTitle>
        <QuestionnaireChoices
          className={step === "job" ? "sm:grid-cols-2" : ""}
        >
          {Object.entries(choices[step]).map(([value, label]) => (
            <QuestionnaireChoice
              key={value}
              value={value}
              checked={value === answers[step]}
              className="min-h-12 items-center rounded-xl px-4"
              onChange={(e) => {
                if (!e.target.checked) return

                update(
                  step === "job" && value !== answers.job
                    ? {
                        ...answers,
                        job: value as SetupAnswers["job"],
                        apps: [],
                        sites: [],
                        custom: "",
                      }
                    : { ...answers, [step]: value }
                )
              }}
            >
              {label}
            </QuestionnaireChoice>
          ))}
        </QuestionnaireChoices>
        {step === "job" && answers.job === "custom" && (
          <Field data-invalid={!customValid && !!answers.custom}>
            <FieldLabel htmlFor="quick-job">
              What should your bot do?
            </FieldLabel>
            <Input
              autoFocus
              id="quick-job"
              className="h-11"
              value={answers.custom}
              onChange={(e) => update({ ...answers, custom: e.target.value })}
              maxLength={100}
              placeholder="Compare flights to Chicago"
              aria-invalid={!customValid && !!answers.custom}
            />
            {!customValid && answers.custom && (
              <FieldError>Enter a job without passwords or keys.</FieldError>
            )}
          </Field>
        )}
      </QuestionnaireItem>
    </Questionnaire>
  )
}
