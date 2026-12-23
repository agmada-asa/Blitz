/** The lab kit's buttons and form controls, built on the app's own. Props are described in `lib/labs/api.d.ts`. */
import { useId, type KeyboardEvent, type ReactNode } from "react"

import { Button as AppButton } from "@/components/ui/button"
import { Checkbox as AppCheckbox } from "@/components/ui/checkbox"
import { ArrowDownIcon } from "@/components/ui/icon"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Slider as AppSlider } from "@/components/ui/slider"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"

import type { PropsOf } from "./layout"
import { formatNumber } from "./tools"

/** Border colours for a checked field. */
const STATUS = {
  right: "border-(--chart-3) ring-1 ring-(--chart-3)",
  wrong: "border-destructive ring-1 ring-destructive",
}

/** A label above its control. */
function Field({
  id,
  label,
  hidden,
  wide,
  children,
}: {
  id: string
  label: string
  hidden?: boolean
  /** Fills the line, for longer writing. */
  wide?: boolean
  children: ReactNode
}) {
  return (
    <div
      className={cn(
        "flex w-full min-w-0 flex-col gap-1.5",
        !wide && "max-w-sm"
      )}
    >
      <Label htmlFor={id} className={hidden ? "sr-only" : undefined}>
        {label}
      </Label>
      {children}
    </div>
  )
}

/** A button at a comfortable touch size. */
export function Button({
  children,
  onClick,
  variant = "outline",
  size = "md",
  disabled,
  pressed,
  label,
}: PropsOf<"Button">) {
  return (
    <AppButton
      type="button"
      variant={
        (
          {
            primary: "default",
            outline: "outline",
            quiet: "ghost",
            danger: "destructive",
          } as const
        )[variant]
      }
      aria-label={label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={() => onClick?.()}
      className={cn(
        "h-auto max-w-full text-center whitespace-normal",
        size === "sm" ? "min-h-8 px-3 py-1" : "min-h-10 px-4 py-1.5",
        // The tint replaces a filled variant's background, so its text colour has to go too.
        pressed &&
          "border-brand bg-brand/12 text-foreground hover:bg-brand/18 dark:border-brand dark:bg-brand/18 dark:hover:bg-brand/24"
      )}
    >
      {children}
    </AppButton>
  )
}

/** A slider with its value beside the label. */
export function Slider({
  label,
  value,
  onChange,
  min,
  max,
  step = 1,
  format = formatNumber,
  disabled,
}: PropsOf<"Slider">) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="min-w-0 font-medium">{label}</span>
        <span className="shrink-0 text-muted-foreground tabular-nums">
          {format(value)}
        </span>
      </div>
      <AppSlider
        className="py-2.5"
        value={[value]}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        onValueChange={([next]) => onChange(next)}
        // Radix names the thumb from the root's label.
        aria-label={label}
      />
    </div>
  )
}

/** A number box with an optional unit. */
export function NumberInput({
  label,
  value,
  onChange,
  min,
  max,
  step,
  unit,
  disabled,
  status,
}: PropsOf<"NumberInput">) {
  const id = useId()
  return (
    <Field id={id} label={label}>
      <div className="flex items-center gap-2">
        <Input
          id={id}
          type="number"
          inputMode="decimal"
          className={cn("h-10 max-w-40 tabular-nums", status && STATUS[status])}
          value={value ?? ""}
          min={min}
          max={max}
          step={step ?? "any"}
          disabled={disabled}
          aria-invalid={status === "wrong" ? true : undefined}
          onChange={(event) => {
            const next =
              event.target.value === "" ? null : Number(event.target.value)
            onChange(next === null || Number.isFinite(next) ? next : null)
          }}
        />
        {unit ? (
          <span className="text-sm text-muted-foreground">{unit}</span>
        ) : null}
      </div>
    </Field>
  )
}

/** A one-line text box. */
export function TextInput({
  label,
  value,
  onChange,
  placeholder,
  hideLabel,
  onEnter,
  disabled,
  status,
}: PropsOf<"TextInput">) {
  const id = useId()
  return (
    <Field id={id} label={label} hidden={hideLabel}>
      <Input
        id={id}
        className={cn("h-10", status && STATUS[status])}
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        aria-invalid={status === "wrong" ? true : undefined}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event: KeyboardEvent) => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing)
            onEnter?.()
        }}
      />
    </Field>
  )
}

/** A box for longer writing, with an optional word count. */
export function TextArea({
  label,
  value,
  onChange,
  placeholder,
  rows = 5,
  count,
  disabled,
}: PropsOf<"TextArea">) {
  const id = useId()
  const words = value.trim() ? value.trim().split(/\s+/).length : 0
  return (
    <Field id={id} label={label} wide>
      <Textarea
        id={id}
        className="leading-relaxed"
        style={{ minHeight: `${rows * 1.65 + 1}rem` }}
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      />
      {count ? (
        <span className="text-xs text-muted-foreground tabular-nums">
          {words} {words === 1 ? "word" : "words"}
        </span>
      ) : null}
    </Field>
  )
}

/** A list of choices. The browser's own, since a floating list would be cut off by the frame's edge. */
export function Select({
  label,
  value,
  onChange,
  options,
  hideLabel,
  disabled,
}: PropsOf<"Select">) {
  const id = useId()
  return (
    <Field id={id} label={label} hidden={hideLabel}>
      <div className="relative">
        <select
          id={id}
          value={value}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
          className="h-10 w-full min-w-0 cursor-pointer appearance-none rounded-lg border border-input bg-background pr-9 pl-2.5 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-default disabled:opacity-50 md:text-sm dark:bg-card"
        >
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <ArrowDownIcon
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 text-muted-foreground"
        />
      </div>
    </Field>
  )
}

/** An on or off setting. */
export function Switch({
  label,
  checked,
  onChange,
  disabled,
}: PropsOf<"Switch">) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="flex min-h-10 max-w-full cursor-pointer items-center gap-2.5 rounded-lg text-left text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:opacity-50"
    >
      <span
        aria-hidden="true"
        className={cn(
          "flex h-6 w-10 shrink-0 items-center rounded-full p-0.5 transition-colors",
          checked ? "bg-brand" : "bg-input"
        )}
      >
        <span
          className={cn(
            "size-5 rounded-full bg-background shadow-sm transition-transform",
            checked && "translate-x-4"
          )}
        />
      </span>
      {label}
    </button>
  )
}

/** A box to tick. */
export function Checkbox({
  label,
  checked,
  onChange,
  disabled,
}: PropsOf<"Checkbox">) {
  const id = useId()
  return (
    <label
      htmlFor={id}
      className="flex min-h-10 min-w-0 cursor-pointer items-center gap-3 text-[0.95rem]"
    >
      <AppCheckbox
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={(next) => onChange(next === true)}
      />
      <span className="min-w-0">{label}</span>
    </label>
  )
}

/** A short choice with every option visible. */
export function Segmented({
  label,
  value,
  onChange,
  options,
  hideLabel,
  disabled,
}: PropsOf<"Segmented">) {
  const group = (
    <div
      role="radiogroup"
      aria-label={label}
      className="flex w-fit max-w-full flex-wrap gap-1 rounded-xl bg-muted p-1"
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          disabled={disabled}
          onClick={() => onChange(option.value)}
          className={cn(
            "min-h-8 cursor-pointer rounded-lg px-3 py-1 text-sm font-medium text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:opacity-60",
            option.value === value && "bg-background text-foreground shadow-sm"
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
  if (hideLabel) return group
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span aria-hidden="true" className="text-sm font-medium">
        {label}
      </span>
      {group}
    </div>
  )
}
