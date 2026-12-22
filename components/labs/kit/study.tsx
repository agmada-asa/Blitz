/** The lab kit's study components: questions, feedback, steps, timers and results. Props are described in `lib/labs/api.d.ts`. */
import { useEffect, useRef, useState } from "react"

import type * as Api from "@/lib/labs/api"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { CancelIcon, CheckIcon } from "@/components/ui/icon"
import { cn } from "@/lib/utils"

import { Button } from "./controls"
import { Row, TONE_SURFACE, TONE_TEXT, type PropsOf } from "./layout"
import { useSaved } from "./runtime"
import { formatNumber } from "./tools"

/** A tick or cross, named for screen readers. */
export function Mark({ right }: { right: boolean }) {
  const Icon = right ? CheckIcon : CancelIcon
  return (
    <span className={cn("shrink-0", right ? "text-(--chart-3)" : "text-destructive")}>
      <Icon aria-hidden="true" className="size-4.5" strokeWidth={2.4} />
      <span className="sr-only">{right ? "Right" : "Wrong"}</span>
    </span>
  )
}

/** Multiple choice: pick, check, then see which options were right and why. */
export function Question({ prompt, options, answer, explanation, onAnswer }: PropsOf<"Question">) {
  const several = Array.isArray(answer)
  const right = several ? answer : [answer]
  const [picked, setPicked] = useState<number[]>([])
  const [checked, setChecked] = useState(false)
  const correct = picked.length === right.length && picked.every((index) => right.includes(index))

  /** Picks an option, or adds and removes it when several can be right. */
  function pick(index: number) {
    if (!several) setPicked([index])
    else setPicked((now) => (now.includes(index) ? now.filter((other) => other !== index) : [...now, index]))
  }

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="max-w-prose font-medium">{prompt}</div>
      {several ? <p className="-mt-2 text-sm text-muted-foreground">Choose every answer that fits.</p> : null}
      <div role={several ? "group" : "radiogroup"} className="flex flex-col gap-2">
        {options.map((option, index) => {
          const isPicked = picked.includes(index)
          const isRight = right.includes(index)
          return (
            <button
              key={index}
              type="button"
              role={several ? "checkbox" : "radio"}
              aria-checked={isPicked}
              disabled={checked}
              onClick={() => pick(index)}
              className={cn(
                "flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-lg border border-border bg-background px-3.5 py-2 text-left text-[0.95rem] transition-colors outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:hover:bg-background",
                isPicked && !checked && "border-brand bg-brand/10 hover:bg-brand/15",
                checked && isRight && cn(TONE_SURFACE.good, "disabled:hover:bg-(--chart-3)/12"),
                checked && isPicked && !isRight && cn(TONE_SURFACE.bad, "disabled:hover:bg-destructive/10")
              )}
            >
              <span className="min-w-0 flex-1">{option}</span>
              {checked && (isRight || isPicked) ? <Mark right={isRight} /> : null}
            </button>
          )
        })}
      </div>
      {checked ? (
        <Feedback tone={correct ? "right" : "wrong"}>{explanation}</Feedback>
      ) : (
        <Row>
          <Button
            variant="primary"
            disabled={!picked.length}
            onClick={() => {
              setChecked(true)
              onAnswer?.(correct, picked)
            }}
          >
            Check
          </Button>
        </Row>
      )}
    </div>
  )
}

/** Says how it went and why. */
export function Feedback({ tone, title, children }: PropsOf<"Feedback">) {
  const heading = title ?? { right: "Right", wrong: "Not quite", partial: "Partly right", info: null }[tone]
  return (
    <div
      role="status"
      className={cn(
        "min-w-0 rounded-lg border px-4 py-3 text-[0.95rem] leading-relaxed",
        TONE_SURFACE[({ right: "good", wrong: "bad", partial: "warn", info: "neutral" } as const)[tone]]
      )}
    >
      {heading ? (
        <p className="flex items-center gap-2 font-medium">
          {tone === "right" || tone === "wrong" ? <Mark right={tone === "right"} /> : null}
          {heading}
        </p>
      ) : null}
      {children ? <div className={cn("max-w-prose", heading && "mt-1")}>{children}</div> : null}
    </div>
  )
}

/** Help behind a button. */
export function Hint({ label = "Show a hint", children }: PropsOf<"Hint">) {
  return (
    <Collapsible className="min-w-0">
      <CollapsibleTrigger className="group min-h-9 cursor-pointer rounded-lg text-sm font-medium text-brand outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
        <span className="group-data-[state=open]:hidden">{label}</span>
        <span className="hidden group-data-[state=open]:inline">Hide hint</span>
      </CollapsibleTrigger>
      <CollapsibleContent className="max-w-prose border-l-2 border-brand/50 pl-3 text-[0.95rem] leading-relaxed">
        {children}
      </CollapsibleContent>
    </Collapsible>
  )
}

/** Walks through a process a step at a time, or plays it. */
export function StepControls({ step, count, onStep, speed = 1000, locked }: PropsOf<"StepControls">) {
  const [playing, setPlaying] = useState(false)
  const atEnd = step >= count - 1
  const running = playing && !atEnd && !locked
  const latest = useRef(onStep)
  useEffect(() => {
    latest.current = onStep
  })
  useEffect(() => {
    if (!running) return
    const timer = window.setTimeout(() => latest.current(step + 1), speed)
    return () => window.clearTimeout(timer)
  }, [running, speed, step])
  return (
    <Row gap="sm">
      <Button disabled={step <= 0} onClick={() => (setPlaying(false), onStep(step - 1))}>
        Back
      </Button>
      <Button variant="primary" disabled={atEnd || locked} onClick={() => (setPlaying(false), onStep(step + 1))}>
        Next
      </Button>
      <Button disabled={atEnd || locked} onClick={() => setPlaying(!running)}>
        {running ? "Pause" : "Play"}
      </Button>
      <Button variant="quiet" disabled={step <= 0} onClick={() => (setPlaying(false), onStep(0))}>
        Reset
      </Button>
      <span className="text-sm text-muted-foreground tabular-nums">
        Step {Math.min(step + 1, count)} of {count}
      </span>
    </Row>
  )
}

/** The clock itself; `left` is held by its caller, saved or not. */
function Clock({
  left,
  setLeft,
  running,
  onEnd,
}: {
  left: number
  setLeft: (next: (left: number) => number) => void
  running: boolean
  onEnd?: () => void
}) {
  const latest = useRef(onEnd)
  const counting = running && left > 0
  useEffect(() => {
    latest.current = onEnd
  })
  useEffect(() => {
    if (!counting) return
    const timer = window.setInterval(() => setLeft((now) => Math.max(0, now - 1)), 1000)
    return () => window.clearInterval(timer)
  }, [counting, setLeft])
  // Fires once, when the clock runs out rather than when a finished one is reopened.
  const wasCounting = useRef(false)
  useEffect(() => {
    if (wasCounting.current && left === 0) latest.current?.()
    wasCounting.current = counting
  }, [counting, left])
  const urgent = left <= 60
  return (
    <span
      role="timer"
      aria-label="Time left"
      className={cn("text-lg font-semibold tabular-nums", urgent ? TONE_TEXT.bad : TONE_TEXT.neutral)}
    >
      {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}
    </span>
  )
}

/** A countdown whose time left is saved. */
function SavedTimer({ saveAs, seconds, running, onEnd }: PropsOf<"Timer"> & { saveAs: string }) {
  const [left, setLeft] = useSaved(saveAs, seconds)
  return <Clock left={left} setLeft={setLeft} running={running} onEnd={onEnd} />
}

/** A countdown that starts over each time. */
function PlainTimer({ seconds, running, onEnd }: PropsOf<"Timer">) {
  const [left, setLeft] = useState(seconds)
  return <Clock left={left} setLeft={setLeft} running={running} onEnd={onEnd} />
}

/** A countdown, carried on from last time when it has a key. */
export function Timer(props: PropsOf<"Timer">) {
  return props.saveAs ? <SavedTimer key={props.saveAs} {...props} saveAs={props.saveAs} /> : <PlainTimer {...props} />
}

/** Fill colours for a tone. */
const FILL: Record<Api.Tone, string> = {
  neutral: "bg-muted-foreground",
  brand: "bg-brand",
  good: "bg-(--chart-3)",
  warn: "bg-(--chart-4)",
  bad: "bg-destructive",
}

/** How far along something is. */
export function ProgressBar({ value, max, label, tone = "brand" }: PropsOf<"ProgressBar">) {
  const share = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      {label ? (
        <div className="flex justify-between gap-3 text-sm">
          <span className="min-w-0">{label}</span>
          <span className="text-muted-foreground tabular-nums">
            {formatNumber(value)} of {formatNumber(max)}
          </span>
        </div>
      ) : null}
      <div
        role="progressbar"
        aria-label={label ?? "Progress"}
        aria-valuemin={0}
        aria-valuemax={max}
        aria-valuenow={value}
        className="h-2 overflow-hidden rounded-full bg-muted"
      >
        <div className={cn("h-full rounded-full transition-[width]", FILL[tone])} style={{ width: `${share * 100}%` }} />
      </div>
    </div>
  )
}

/** Goals to meet, each ticked once it is. */
export function Goals({ items, title = "Goals" }: PropsOf<"Goals">) {
  return (
    <section className="flex min-w-0 flex-col gap-2">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="min-w-0 font-medium">{title}</h3>
        <span className="shrink-0 text-sm text-muted-foreground tabular-nums">
          {items.filter((item) => item.done).length} of {items.length}
        </span>
      </div>
      <ul className="flex flex-col gap-2.5">
        {items.map((item, index) => (
          <li key={index} className="flex items-start gap-2.5 text-[0.95rem]">
            <span
              className={cn(
                "mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border",
                item.done ? "border-transparent bg-(--chart-3) text-background" : "border-muted-foreground/50"
              )}
            >
              {item.done ? <CheckIcon aria-hidden="true" className="size-3.5" strokeWidth={3} /> : null}
              <span className="sr-only">{item.done ? "Met" : "Not met yet"}</span>
            </span>
            <div className="min-w-0">
              <div className={cn(item.done && "text-muted-foreground")}>{item.label}</div>
              {item.note ? <div className="text-sm text-muted-foreground">{item.note}</div> : null}
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Figures side by side. */
export function Stats({ items }: PropsOf<"Stats">) {
  return (
    <dl className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,7.5rem),1fr))] gap-x-6 gap-y-4">
      {items.map((item) => (
        <div key={item.label} className="min-w-0">
          <dt className="text-sm text-muted-foreground">{item.label}</dt>
          <dd className={cn("mt-0.5 text-xl font-semibold break-words tabular-nums", TONE_TEXT[item.tone ?? "neutral"])}>
            {item.value}
          </dd>
          {item.note ? <dd className="text-xs text-muted-foreground">{item.note}</dd> : null}
        </div>
      ))}
    </dl>
  )
}

/** The score at the end, with each answer. */
export function Results({ score, outOf, items, onRetry, children }: PropsOf<"Results">) {
  const share = outOf > 0 ? score / outOf : 0
  return (
    <section aria-label="Results" className="flex min-w-0 flex-col gap-4 rounded-xl border border-border bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-sm text-muted-foreground">Your score</p>
          <p className="text-3xl font-semibold tabular-nums">
            {formatNumber(score)}
            <span className="text-lg text-muted-foreground"> of {formatNumber(outOf)}</span>
          </p>
        </div>
        {onRetry ? (
          <Button variant="primary" onClick={onRetry}>
            Try again
          </Button>
        ) : null}
      </div>
      <ProgressBar value={score} max={outOf} tone={share >= 0.7 ? "good" : share >= 0.4 ? "warn" : "bad"} />
      {items?.length ? (
        <ul className="divide-y divide-border">
          {items.map((item, index) => (
            <li key={index} className="flex items-start gap-3 py-2.5">
              <span className="pt-0.5">
                <Mark right={item.right} />
              </span>
              <div className="min-w-0 text-[0.95rem]">
                <div className="font-medium">{item.label}</div>
                {item.detail ? <div className="mt-0.5 text-muted-foreground">{item.detail}</div> : null}
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      {children}
    </section>
  )
}
