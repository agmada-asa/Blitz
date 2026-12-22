/**
 * A pill of two to four choices where one is always on, such as how a list is
 * grouped or which theme is used. It matches the tabs in a page's header; use
 * those instead when each choice has its own address.
 */

import { cn } from "@/lib/utils"

/**
 * Renders the choices as one row of toggle buttons.
 * @param label What is being chosen, for screen readers.
 * @param options The choices, in order.
 * @param value The choice that is on.
 * @param onChange Called with the choice that was pressed.
 */
export function SegmentedControl<Value extends string>({
  label,
  options,
  value,
  onChange,
  className,
}: {
  label: string
  options: readonly { value: Value; label: string }[]
  value: Value
  onChange: (value: Value) => void
  className?: string
}) {
  return (
    <div role="group" aria-label={label} className={cn("flex rounded-full bg-muted p-1", className)}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
          className={cn(
            "flex h-9 min-w-0 flex-1 cursor-pointer items-center justify-center rounded-full px-4 text-[15px] font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
            option.value === value
              ? "bg-background text-foreground"
              : "text-muted-foreground hover:text-foreground"
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}
