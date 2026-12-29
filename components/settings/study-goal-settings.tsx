"use client"

/**
 * Lets the learner choose the daily XP goal that keeps their streak going,
 * and when the desktop app reminds them if the goal is not met.
 */

import { useMutation, useQuery } from "convex/react"
import { useState } from "react"

import { SectionHeading } from "@/components/page-container"
import { SETTING_SELECT, SettingRow } from "@/components/settings/setting-row"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { api } from "@/convex/_generated/api"
import { cn } from "@/lib/utils"

/** Goal presets, described by roughly what each takes. */
const GOALS = [
  { xp: 30, detail: "A few questions" },
  { xp: 50, detail: "One section and a short practice quiz" },
  { xp: 100, detail: "Two sections and a practice quiz" },
  { xp: 150, detail: "A whole unit" },
] as const

/** Reminder hours offered, as local 24-hour clock hours. */
const REMINDER_HOURS = [16, 17, 18, 19, 20, 21, 22]

/** Select value meaning no reminder. */
const REMINDER_OFF = "off"

/** Renders the daily goal choices and reminder time, saving changes immediately. */
export function StudyGoalSettings() {
  const setting = useQuery(api.progress.dailyGoalSetting, {})
  const save = useMutation(api.progress.setDailyGoal)
  const saveReminder = useMutation(api.progress.setReminderHour)
  const [error, setError] = useState("")
  const current = setting?.xp

  return (
    <section aria-labelledby="daily-goal-heading">
      <SectionHeading id="daily-goal-heading" first>
        Daily goal
      </SectionHeading>
      <RadioGroup
        aria-labelledby="daily-goal-heading"
        // Always controlled: no option is selected until the saved goal loads.
        value={current === undefined ? "" : String(current)}
        onValueChange={(value) => {
          setError("")
          save({ xp: Number(value) }).catch(() => setError("The goal couldn't be saved. Try again."))
        }}
        className="mb-3.5 gap-2.5 sm:grid-cols-2"
        disabled={current === undefined}
      >
        {GOALS.map((goal) => (
          <label
            key={goal.xp}
            className={cn(
              "flex cursor-pointer items-center gap-3.5 rounded-2xl border border-border bg-card px-4.5 py-3.5 transition-colors hover:bg-muted/60 md:py-4",
              current === goal.xp && "border-brand bg-brand/[0.09] hover:bg-brand/[0.09]"
            )}
          >
            <RadioGroupItem
              value={String(goal.xp)}
              className="size-5.5 data-[state=checked]:border-brand data-[state=checked]:bg-brand [&_[data-slot=radio-group-indicator]>span]:bg-background"
            />
            <span className="min-w-0 flex-1">
              <span className="block text-base font-semibold">{goal.xp} XP</span>
              <span className="block text-[15px] leading-snug text-muted-foreground">{goal.detail}</span>
            </span>
          </label>
        ))}
      </RadioGroup>
      <SettingRow
        title="Daily reminder"
        detail="From the desktop app, if you haven’t met your goal by this time."
        htmlFor="study-reminder"
      >
        <Select
          value={
            setting === undefined
              ? ""
              : setting.reminderHour === null
                ? REMINDER_OFF
                : String(setting.reminderHour)
          }
          onValueChange={(value) => {
            setError("")
            saveReminder({ hour: value === REMINDER_OFF ? null : Number(value) }).catch(() =>
              setError("The reminder couldn't be saved. Try again.")
            )
          }}
          disabled={setting === undefined}
        >
          <SelectTrigger id="study-reminder" className={cn(SETTING_SELECT, "w-26")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={REMINDER_OFF}>Off</SelectItem>
            {REMINDER_HOURS.map((hour) => (
              <SelectItem key={hour} value={String(hour)}>
                {`${String(hour).padStart(2, "0")}:00`}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingRow>
      {error ? (
        <p role="alert" className="text-[15px] text-destructive">
          {error}
        </p>
      ) : null}
    </section>
  )
}
