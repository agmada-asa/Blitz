/** Shows how many answers in a row were correct, beside a drill's or Review's title. */

import { COMBO_START, comboBonus } from "@/lib/progress"

/**
 * Renders the run once it is long enough to earn extra XP, and nothing before.
 * @param run Correct answers in a row.
 */
export function RunNote({ run }: { run: number }) {
  if (run < COMBO_START) return null
  return (
    <span key={run} className="combo-chip tabular-nums">
      {run} in a row<span className="hidden sm:inline">, +{comboBonus(run)} XP</span>
    </span>
  )
}
