"use client"

/**
 * A pill of a few short choices where one is always on, such as how a list is
 * grouped or which theme is used. It matches the tabs in a page's header; use
 * those instead when each choice has its own address.
 */

import { useId } from "react"

import { SlidingPill } from "@/components/motion/sliding-pill"
import { cn } from "@/lib/utils"

/**
 * Renders the choices as one row of toggle buttons.
 * @param label What is being chosen, for screen readers.
 * @param options The choices, in order.
 * @param value The choice that is on.
 * @param onChange Called with the choice that was pressed.
 * @param pillClassName Changes the background of the choice that is on. Colour it
 *   here and not on the button, which the pill covers.
 */
export function SegmentedControl<Value extends string>({
  label,
  options,
  value,
  onChange,
  className,
  pillClassName,
}: {
  label: string
  options: readonly { value: Value; label: string }[]
  value: Value
  onChange: (value: Value) => void
  className?: string
  pillClassName?: string
}) {
  const id = useId()
  return (
    <div role="group" aria-label={label} className={cn("isolate flex rounded-full bg-muted p-1", className)}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
          className={cn(
            "relative isolate flex h-9 min-w-0 flex-1 cursor-pointer items-center justify-center rounded-full px-4 text-[15px] font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
            // The others sit above the one that is on, so its pill slides behind their words.
            option.value === value ? "text-foreground" : "z-1 text-muted-foreground hover:text-foreground"
          )}
        >
          {option.value === value ? <SlidingPill group={id} className={pillClassName} /> : null}
          {option.label}
        </button>
      ))}
    </div>
  )
}
