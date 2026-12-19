"use client"

import { useEffect, useRef, useState } from "react"
import { useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { nanoid } from "nanoid"
import { ArrowLeftIcon, ArrowRightIcon, PlayIcon } from "lucide-react"
import { ChatAvatar } from "@/components/chat-avatar"
import { Button } from "@/components/ui/button"
import { DialogTitle } from "@/components/ui/dialog"
import { Progress } from "@/components/ui/progress"
import { Preferences, SetupQuestion, questions, type Step } from "./question"
import { Spinner } from "@/components/ui/spinner"
import type { ConnectAppAction } from "@/hooks/use-connect-app"
import {
  answersSchema,
  canSelect,
  setupBot,
  type SetupAnswers,
  type SetupContext,
} from "@/lib/quick-setup"
import { reviewedBotSchema, type ReviewedBot } from "@/lib/quick-setup-input"
import { SetupApps } from "./apps"
import type { LoadApps } from "./catalog"
import { trackSetup } from "./events"
import { Review } from "./review"
import { useActivation, type RunSetup } from "./use-activation"

const blank: SetupAnswers = {
  job: "inbox",
  role: "other",
  custom: "",
  apps: [],
  sites: [],
  frequency: "ask",
  style: "short",
}

export function SetupFlow({
  context,
  load,
  run,
  connect,
  skip,
  onStep,
}: {
  context: SetupContext
  load: LoadApps
  run: RunSetup
  connect?: ConnectAppAction
  skip: () => void
  onStep: (step: Step | "confirmed") => void
}) {
  const [answers, setAnswers] = useState(() => {
    if (!context.answers) return blank
    // Connections and the plan can change after the answers were saved.
    const apps: SetupAnswers["apps"] = []
    for (const app of context.answers.apps)
      if (canSelect(context, apps, app)) apps.push(app)
    return { ...context.answers, apps, frequency: "ask" as const }
  })
  const [step, setStep] = useState<Step>("job")
  const [showApps, setShowApps] = useState(false)
  const [enabled, setEnabled] = useState(true)
  const [queued, setQueued] = useState<string[]>([])
  const [requestId] = useState(() => nanoid())
  const [timezone] = useState(
    () => Intl.DateTimeFormat().resolvedOptions().timeZone
  )
  const title = useRef<HTMLHeadingElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const generated = setupBot(answers)
  const form = useForm<ReviewedBot>({
    resolver: zodResolver(reviewedBotSchema),
    defaultValues: generated,
  })
  const activation = useActivation(run, connect)
  const { pending, attempt, connecting, error } = activation
  const once =
    answers.job === "custom" &&
    /\b(once only|one[- ]off|just once|only once)\b/i.test(answers.custom)
  const schedule = context.routineAvailable && !once
  const steps = Object.keys(questions) as Step[]
  const index = steps.indexOf(step)
  const frequency = schedule ? answers.frequency : "ask"
  const customValid =
    answers.job !== "custom" || answersSchema.safeParse(answers).success
  function go(to: Step) {
    setStep(to)
    onStep(to)
  }
  useEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0
    title.current?.focus({ preventScroll: true })
  }, [step, pending])

  function update(next: SetupAnswers) {
    if (next.frequency !== answers.frequency) setEnabled(true)
    if (next.job !== answers.job) setShowApps(false)
    if (next.apps !== answers.apps)
      setQueued((list) =>
        list.filter((slug) => next.apps.some((app) => app.slug === slug))
      )
    const draft = setupBot(next)
    const current = form.getValues()
    // Preserve edits across Back and app changes, refreshing untouched fields.
    for (const key of ["name", "job", "instructions"] as const) {
      if (current[key] === generated[key] || next.job !== answers.job)
        form.setValue(key, draft[key])
    }
    // Keep custom additions when the person edited around the generated steps.
    if (
      current.instructions !== generated.instructions &&
      next.job === answers.job &&
      current.instructions.includes(generated.instructions)
    ) {
      form.setValue(
        "instructions",
        current.instructions.replace(
          generated.instructions,
          () => draft.instructions
        )
      )
    }
    setAnswers(next)
  }
  function next() {
    if (step === "review" || !customValid) return
    trackSetup("question_answered", {
      id: step,
      answer: step === "job" ? answers.job : answers.style,
    })
    go(steps[index + 1])
  }
  function back() {
    go(steps[index - 1])
  }
  function restart() {
    setShowApps(false)
    setAnswers(blank)
    form.reset(setupBot(blank))
    setQueued([])
    setEnabled(true)
    go("job")
  }
  const submit = form.handleSubmit(async (bot) => {
    onStep("confirmed")
    const reviewed = {
      ...answers,
      frequency: enabled ? frequency : ("ask" as const),
    }
    await activation.begin({
      input: { requestId, timezone, answers: reviewed, bot },
      queue: answers.apps.filter(
        (app) =>
          queued.includes(app.slug) &&
          !app.noAuth &&
          !context.active.includes(app.slug)
      ),
    })
  })
  useEffect(() => {
    if (error && !pending) onStep("review")
  }, [error, pending, onStep])
  const app = pending?.queue[0]
  if (pending)
    return (
      <div className="space-y-4 p-6">
        <DialogTitle ref={title} tabIndex={-1}>
          {app ? `Connect ${app.name}` : "Setting up your bot"}
        </DialogTitle>
        {error ? (
          <>
            <p role="alert">{error}</p>
            <Button size="lg" onClick={() => activation.begin(pending)}>
              Try again
            </Button>
          </>
        ) : app ? (
          <>
            {attempt ? (
              <p role="status">
                Sign in in the authorization tab, then come back here.{" "}
                <a
                  className="inline-flex min-h-11 items-center underline"
                  href={attempt.url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Open sign-in
                </a>
              </p>
            ) : (
              <Button
                size="lg"
                disabled={connecting}
                onClick={() => activation.begin(pending)}
              >
                {connecting ? "Opening sign-in…" : `Connect ${app.name}`}
              </Button>
            )}
            <Button
              size="lg"
              variant="ghost"
              disabled={connecting}
              onClick={activation.defer}
            >
              Connect later
            </Button>
          </>
        ) : (
          <div role="status" className="flex items-center gap-2">
            <Spinner />
            Opening your chat…
          </div>
        )}
      </div>
    )

  return (
    <>
      <div className="shrink-0 space-y-2 px-5 pt-3 sm:px-7">
        <div className="flex items-center justify-between gap-1">
          <span className="text-xs text-muted-foreground">
            Step {index + 1} of {steps.length}
          </span>
          <Button
            variant="ghost"
            className="h-11 px-2 text-muted-foreground"
            onClick={skip}
          >
            Cancel
          </Button>
        </div>
        <Progress
          aria-label="Setup progress"
          value={index + 1}
          max={steps.length}
        />
      </div>
      <div
        ref={scroll}
        className="min-h-0 space-y-5 overflow-y-auto overscroll-contain px-5 py-5 sm:px-7"
      >
        <div className="flex items-center gap-3">
          <ChatAvatar
            seed={step === "job" ? "blob:bean:8" : generated.avatar}
            className="size-12"
            identity="quick-setup"
            interactive
          />
          <DialogTitle
            ref={title}
            tabIndex={-1}
            className="min-w-0 pr-0 text-balance outline-none sm:text-2xl"
          >
            {questions[step]}
          </DialogTitle>
        </div>
        {step === "review" ? (
          <form id="quick-review" onSubmit={submit}>
            <Review
              form={form}
              answers={{ ...answers, frequency }}
              context={context}
              timezone={timezone}
              enabled={enabled}
              setEnabled={setEnabled}
              connect={queued}
              toggle={(slug) =>
                setQueued((list) =>
                  list.includes(slug)
                    ? list.filter((a) => a !== slug)
                    : [...list, slug]
                )
              }
              editApps={() => {
                setShowApps(true)
                go("personalize")
              }}
            />
            {!context.routineAvailable && (
              <p className="mt-2 text-muted-foreground">
                Your routine limit is reached. This bot will run on request.
              </p>
            )}
            {error && (
              <p role="alert">
                {error}{" "}
                <a
                  className="inline-flex min-h-11 items-center underline"
                  href="/pricing"
                >
                  View plans
                </a>
              </p>
            )}
          </form>
        ) : (
          <>
            <SetupQuestion
              key={step}
              step={step === "job" ? "job" : "style"}
              answers={answers}
              next={next}
              customValid={customValid}
              update={update}
            />
            {step === "personalize" && (
              <>
                <Preferences
                  answers={answers}
                  schedule={schedule}
                  update={update}
                />
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11 w-full"
                  aria-expanded={showApps}
                  onClick={() => setShowApps(!showApps)}
                >
                  {showApps
                    ? "Hide apps and sites"
                    : "Choose apps and sites (optional)"}
                </Button>
                {showApps && (
                  <SetupApps
                    context={context}
                    answers={answers}
                    load={load}
                    change={update}
                  />
                )}
              </>
            )}
          </>
        )}
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-1 border-t px-3 py-3 sm:px-6">
        <Button
          type="button"
          className="h-11 px-2"
          variant="ghost"
          onClick={back}
          disabled={index === 0}
        >
          <ArrowLeftIcon className="max-[360px]:hidden" />
          Back
        </Button>
        {step === "review" ? (
          <>
            <Button
              type="button"
              className="h-11 px-2"
              variant="ghost"
              onClick={restart}
            >
              Start over
            </Button>
            <Button
              type="submit"
              form="quick-review"
              className="h-11 px-4 max-[360px]:px-3"
              disabled={form.formState.isSubmitting}
            >
              <PlayIcon className="max-[360px]:hidden" />
              Run it now
            </Button>
          </>
        ) : (
          <Button
            type="button"
            className="h-11"
            onClick={next}
            disabled={!customValid}
          >
            {step === "personalize" ? "Review bot" : "Continue"}
            <ArrowRightIcon />
          </Button>
        )}
      </div>
    </>
  )
}
