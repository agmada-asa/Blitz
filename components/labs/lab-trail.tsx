/**
 * What an agent is doing on a lab, where its cover will be: the last few steps,
 * with the newest at the bottom and the older ones fading.
 */
import { CheckIcon, LoadingIcon } from "@/components/ui/icon"
import type { LabStep } from "@/lib/labs/steps"
import { cn } from "@/lib/utils"

/** How faint each of the `LAB_TRAIL_STEPS` is, counting back from the newest. */
const FADE = ["", "", "opacity-65", "opacity-35"]

/** Shown until the agent has done anything. */
const STARTING: LabStep = { id: "starting", text: "Getting started", done: false }

/**
 * Renders the steps, filling its box.
 * The newest always counts as under way, since the agent is thinking about it or what follows until the next one starts.
 */
export function LabTrail({ steps }: { steps: readonly LabStep[] }) {
  const shown = steps.length ? steps : [STARTING]
  return (
    <ol
      aria-label="Latest steps"
      className="flex size-full flex-col justify-end gap-1.5 overflow-hidden p-3 text-[13px] leading-snug md:gap-2 md:p-4 md:text-sm"
    >
      {shown.map((step, index) => {
        const age = shown.length - 1 - index
        return (
          <li
            key={step.id}
            className={cn(
              "flex min-w-0 shrink-0 items-start gap-2 transition-opacity duration-300 motion-reduce:transition-none",
              age === 0
                ? "animate-in text-foreground duration-300 fade-in-0 slide-in-from-bottom-2 motion-reduce:animate-none"
                : "text-muted-foreground",
              FADE[age]
            )}
          >
            <span aria-hidden="true" className="grid size-4 shrink-0 translate-y-px place-items-center text-brand">
              {age === 0 ? (
                <LoadingIcon className="size-4 animate-spin motion-reduce:animate-none" />
              ) : step.done ? (
                <CheckIcon className="size-4" />
              ) : (
                <span className="size-1.5 rounded-full bg-muted-foreground" />
              )}
            </span>
            <span className="line-clamp-2 min-w-0 break-words">{step.text}</span>
          </li>
        )
      })}
    </ol>
  )
}
