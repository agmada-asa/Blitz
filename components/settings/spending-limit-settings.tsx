"use client"

/**
 * Spending limits for background tasks while Claude Code is signed in with an
 * API key. Shown under the Claude Code row in Settings' AI tab, and only when
 * that sign-in bills per token; a subscription never sees it. The limits are
 * enforced per background turn by Claude Code itself, through the server in
 * `lib/server/spending-limits.ts`.
 */

import { useMutation, useQuery } from "convex/react"
import { useState } from "react"

import { SettingList, SettingRow } from "@/components/settings/setting-row"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { api } from "@/convex/_generated/api"
import {
  TASK_STEPS_RANGE,
  TASK_USD_RANGE,
  validateSpendingLimits,
} from "@/lib/spending-limits"

/** Look of the two number fields, matching the page's selects. */
const FIELD = "h-11 w-26 rounded-xl border-0 bg-muted px-3.5 text-base md:text-base dark:bg-muted"

/** Form for the per-task dollar and step limits, saved together. */
export function SpendingLimitSettings() {
  const saved = useQuery(api.settings.spendingLimits)
  const save = useMutation(api.settings.saveSpendingLimits)
  // Drafts stay empty until edited, so the inputs show the saved values.
  const [usdDraft, setUsdDraft] = useState<string | null>(null)
  const [stepsDraft, setStepsDraft] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState<{
    tone: "error" | "success"
    message: string
  } | null>(null)
  const usd = usdDraft ?? (saved ? saved.maxTaskUsd.toFixed(2) : "")
  const steps = stepsDraft ?? (saved ? String(saved.maxTaskSteps) : "")
  const changed = usdDraft !== null || stepsDraft !== null

  /** Validates and saves both limits, then shows the saved values. */
  async function saveLimits() {
    setFeedback(null)
    let limits
    try {
      limits = validateSpendingLimits({
        maxTaskUsd: Number(usd),
        maxTaskSteps: Number(steps),
      })
    } catch (error) {
      setFeedback({
        tone: "error",
        message: error instanceof Error ? error.message : "Check the limits.",
      })
      return
    }
    setBusy(true)
    try {
      await save(limits)
      setUsdDraft(null)
      setStepsDraft(null)
      setFeedback({ tone: "success", message: "Spending limits saved." })
    } catch {
      setFeedback({
        tone: "error",
        message: "The limits couldn't be saved. Try again.",
      })
    } finally {
      setBusy(false)
    }
  }

  return (
    <section aria-labelledby="spending-limit-title" className="mb-4 rounded-2xl bg-card px-4.5 pt-4 pb-4.5">
      <h3 id="spending-limit-title" className="text-base font-medium">
        Spending limit
      </h3>
      <p className="mt-0.5 text-[15px] leading-snug text-pretty text-muted-foreground">
        Exams, questions, cards and podcasts cost money each time on an API key. A task that goes
        over a limit is stopped. Chats aren’t limited, and other agents can’t be.
      </p>
      <SettingList className="mt-1">
        <SettingRow title="Most one task can spend" detail="In US dollars" htmlFor="spending-limit-usd">
          <Input
            id="spending-limit-usd"
            type="number"
            inputMode="decimal"
            min={TASK_USD_RANGE.min}
            max={TASK_USD_RANGE.max}
            step={0.5}
            value={usd}
            disabled={saved === undefined || busy}
            className={FIELD}
            onChange={(event) => setUsdDraft(event.target.value)}
          />
        </SettingRow>
        <SettingRow
          title="Most steps per task"
          detail="Stops a task that keeps repeating itself"
          htmlFor="spending-limit-steps"
        >
          <Input
            id="spending-limit-steps"
            type="number"
            inputMode="numeric"
            min={TASK_STEPS_RANGE.min}
            max={TASK_STEPS_RANGE.max}
            step={1}
            value={steps}
            disabled={saved === undefined || busy}
            className={FIELD}
            onChange={(event) => setStepsDraft(event.target.value)}
          />
        </SettingRow>
      </SettingList>
      <div className="mt-1 flex items-center justify-between gap-3">
        <p
          aria-live="polite"
          className={`text-[15px] ${feedback?.tone === "error" ? "text-destructive" : "text-muted-foreground"}`}
        >
          {feedback?.message}
        </p>
        <Button
          type="button"
          variant="secondary"
          size="pill-sm"
          disabled={!changed || busy || saved === undefined}
          onClick={() => void saveLimits()}
        >
          {busy ? "Saving" : "Save limits"}
        </Button>
      </div>
    </section>
  )
}
