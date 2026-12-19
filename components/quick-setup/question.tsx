"use client"

import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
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
  job: "What do you want to hand off?",
  personalize: "Personalize your bot",
  review: "Review your bot",
}
export type Step = keyof typeof questions

const preferences = { role: roles, frequency: frequencies }

export function Preferences({
  answers,
  schedule,
  update,
}: {
  answers: SetupAnswers
  schedule: boolean
  update: (answers: SetupAnswers) => void
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {(["role", "frequency"] as const).map((key) =>
        key === "frequency" && !schedule ? null : (
          <Field key={key}>
            <FieldLabel htmlFor={`setup-${key}`}>
              {key === "role" ? "Your role (optional)" : "Schedule"}
            </FieldLabel>
            <NativeSelect
              id={`setup-${key}`}
              className="w-full [&_select]:h-11"
              value={answers[key]}
              onChange={(event) =>
                update({ ...answers, [key]: event.target.value })
              }
            >
              {Object.entries(preferences[key]).map(([value, label]) => (
                <NativeSelectOption key={value} value={value}>
                  {value === "other" ? "No preference" : label}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
        )
      )}
    </div>
  )
}

export function SetupQuestion({
  step,
  answers,
  next,
  customValid,
  update,
}: {
  step: "job" | "style"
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
        <QuestionnaireTitle className={step === "job" ? "sr-only" : "text-sm"}>
          {step === "job" ? questions.job : "How should your bot respond?"}
        </QuestionnaireTitle>
        <QuestionnaireChoices
          className={step === "job" ? "sm:grid-cols-2" : ""}
        >
          {Object.entries(step === "job" ? jobs : styles).map(
            ([value, label]) => (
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
                          frequency: "ask",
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
            )
          )}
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
