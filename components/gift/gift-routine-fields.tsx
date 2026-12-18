import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import type { GiftRoutine } from "@/lib/gift-policy"
import { describeSchedule } from "@/lib/routine-policy"

export function GiftRoutineFields({
  routine,
  onChange,
}: {
  routine?: GiftRoutine
  onChange: (routine?: GiftRoutine) => void
}) {
  if (!routine)
    return (
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() =>
          onChange({
            title: "",
            prompt: "",
            schedule: { kind: "daily", days: [1], time: "09:00" },
          })
        }
      >
        Add a routine
      </Button>
    )
  const { schedule } = routine
  return (
    <fieldset className="space-y-3 border-t pt-3">
      <legend className="float-left text-sm font-semibold">Routine</legend>
      <div className="clear-both grid gap-3 sm:grid-cols-[1fr_auto]">
        <label className="grid gap-2 text-sm font-medium">
          Title on gift
          <Input
            required
            maxLength={60}
            value={routine.title}
            onChange={(event) =>
              onChange({ ...routine, title: event.target.value })
            }
          />
        </label>
        <label className="grid gap-2 text-sm font-medium">
          Recipient’s local time
          <Input
            type="time"
            required
            value={schedule.time}
            onChange={(event) =>
              onChange({
                ...routine,
                schedule: { ...schedule, time: event.target.value },
              })
            }
          />
        </label>
      </div>
      <div
        className="flex flex-wrap gap-1"
        role="group"
        aria-label="Days to run"
      >
        {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((label, day) => {
          const selected = schedule.days.includes(day)
          return (
            <Button
              key={label}
              type="button"
              size="sm"
              variant={selected ? "default" : "outline"}
              disabled={!!schedule.series}
              aria-pressed={selected}
              onClick={() =>
                onChange({
                  ...routine,
                  schedule: {
                    ...schedule,
                    days: selected
                      ? schedule.days.filter((value) => value !== day)
                      : [...schedule.days, day],
                  },
                })
              }
            >
              {label}
            </Button>
          )
        })}
      </div>
      {schedule.series && (
        <details className="text-sm">
          <summary className="cursor-pointer font-medium">
            {schedule.series.questions.length} questions ·{" "}
            {schedule.series.weeklyFrom
              ? describeSchedule(schedule, "UTC")
              : `Starting ${schedule.series.start}`}
          </summary>
          <ol className="mt-2 list-decimal space-y-2 pl-5">
            {schedule.series.questions.map((question, index) => (
              <li key={index}>{question}</li>
            ))}
          </ol>
        </details>
      )}
      <label className="grid gap-2 text-sm font-medium">
        What should the bot do each time?
        <Textarea
          required
          maxLength={2000}
          rows={4}
          value={routine.prompt}
          onChange={(event) =>
            onChange({ ...routine, prompt: event.target.value })
          }
        />
      </label>
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() => onChange()}
      >
        Remove routine
      </Button>
    </fieldset>
  )
}
