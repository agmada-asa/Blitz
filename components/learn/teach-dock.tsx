"use client"

/**
 * The one button floating over the bottom of a lesson, which moves it along.
 * It names the section that comes next while the lesson waits for the learner,
 * and the section being written while the tutor works. On the opening quick
 * check it starts the lesson or skips the check. N does the same as Next from
 * the keyboard. Questions go to Ask Blitz instead, which leaves the lesson
 * undisturbed, and Pause is in the unit's menu.
 */

import { useEffect, type ReactNode } from "react"

import { RollingLabel } from "@/components/motion/rolling-label"
import { Button } from "@/components/ui/button"
import { ArrowRightIcon, LoadingIcon } from "@/components/ui/icon"
import { isTypingTarget } from "@/hooks/use-quiz-shortcuts"
import { TEACH_QUICK_REPLIES } from "@/lib/teach"

/** What the dock should offer for the session's current state. */
export type TeachDockState =
  /** Nothing to do: no material yet, or the lesson is complete. */
  | { kind: "none" }
  | { kind: "starting" }
  /** `section` names what is being written, once it is known. */
  | { kind: "writing"; section?: string }
  /** Compact now is running; nothing can be sent until it finishes. */
  | { kind: "compacting" }
  /** A lesson update is revising the outline; nothing can be sent until it finishes. */
  | { kind: "updating" }
  /** The last reply stopped early. `next` is a section that can be read without a reply, when that comes next. */
  | { kind: "paused"; hasText: boolean; next?: string }
  /** The opening check is on screen; `answered` counts its answered quizzes. */
  | { kind: "precheck"; answered: number }
  /** Waiting for the learner; `next` is the section to come, or null when only the recap is left. */
  | { kind: "ready"; next: string | null }

/** Props for the dock. */
type TeachDockProps = {
  state: TeachDockState
  error: string
  /** Whether the lesson is on screen, so N is only its key there. */
  active: boolean
  onSend: (message: string) => void
  onResume: () => void
}

/** Says what the tutor is doing while nothing can be pressed. */
function busyLabel(state: TeachDockState): string {
  switch (state.kind) {
    case "starting":
      return "Preparing your lesson"
    case "compacting":
      return "Compacting the session"
    case "updating":
      return "Updating the lesson"
    default:
      return state.kind === "writing" && state.section ? `Writing ${state.section}` : "Writing"
  }
}

/**
 * What the button says, with its icon, which rolls on to the next as the lesson moves.
 * @param live Reads changes out, for what the tutor is doing.
 */
function DockLabel({
  text,
  before,
  after,
  live = false,
}: {
  text: string
  before?: ReactNode
  after?: ReactNode
  live?: boolean
}) {
  return (
    <RollingLabel text={text}>
      <span className="flex min-w-0 items-center gap-2">
        {before}
        <span role={live ? "status" : undefined} className="min-w-0 truncate">
          {text}
        </span>
        {after}
      </span>
    </RollingLabel>
  )
}

/** Renders the lesson's current action as a single button. */
export function TeachDock({ state, error, active, onSend, onResume }: TeachDockProps) {
  const ready = active && (state.kind === "ready" || (state.kind === "paused" && Boolean(state.next)))

  // While the lesson waits for the learner, N moves it on unless they are typing or hold a modifier.
  useEffect(() => {
    if (!ready) return
    const onKeyDown = (event: WindowEventMap["keydown"]) => {
      if (event.key.toLowerCase() !== "n") return
      if (event.repeat || event.isComposing || event.defaultPrevented) return
      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey)
        return
      if (isTypingTarget(event.target)) return
      // A dialog such as the session summary takes the keyboard; N belongs to it.
      if (
        event.target instanceof Element &&
        event.target.closest('[role="dialog"]')
      )
        return
      onSend(TEACH_QUICK_REPLIES.next)
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [ready, onSend])

  if (state.kind === "none" && !error) return null

  /** The button that moves on to a section, or to the recap when none is left. */
  function next(title: string | null): ReactNode {
    return (
      <Button
        type="button"
        variant="brand"
        size="pill-lg"
        aria-keyshortcuts="N"
        onClick={() => onSend(TEACH_QUICK_REPLIES.next)}
        className="w-full min-w-0 shrink"
      >
        <DockLabel
          text={title === null ? "Finish lesson" : `Next: ${title}`}
          after={title === null ? null : <ArrowRightIcon aria-hidden="true" className="size-4.5" />}
        />
      </Button>
    )
  }

  /** Chooses the button for the session's current state. */
  function bar(): ReactNode {
    switch (state.kind) {
      case "none":
        return null
      case "precheck":
        return (
          <div className="flex gap-2.5">
            <Button
              type="button"
              variant="secondary"
              size="pill-lg"
              onClick={() => onSend(TEACH_QUICK_REPLIES.skipPrecheck)}
              className="min-w-0 flex-1"
            >
              Skip
            </Button>
            {/* With nothing answered there is nothing to go on, so Skip is the only choice. */}
            {state.answered ? (
              <Button
                type="button"
                variant="brand"
                size="pill-lg"
                onClick={() => onSend(TEACH_QUICK_REPLIES.precheckDone)}
                className="min-w-0 flex-1"
              >
                Start lesson
              </Button>
            ) : null}
          </div>
        )
      case "ready":
        return next(state.next)
      case "paused":
        return (
          <div className="flex gap-2.5">
            <Button
              type="button"
              variant={state.next ? "secondary" : "brand"}
              size="pill-lg"
              onClick={onResume}
              className={state.next ? "shrink-0" : "w-full"}
            >
              {state.hasText ? "Continue writing" : "Try again"}
            </Button>
            {state.next ? next(state.next) : null}
          </div>
        )
      default:
        return (
          <Button type="button" variant="brand" size="pill-lg" disabled className="w-full min-w-0">
            <DockLabel
              text={busyLabel(state)}
              live
              before={
                <LoadingIcon
                  aria-hidden="true"
                  className="size-4.5 animate-spin motion-reduce:animate-none"
                />
              }
            />
          </Button>
        )
    }
  }

  return (
    <div className="mx-auto w-full max-w-[480px] px-4 pt-2 pb-[max(1.125rem,env(safe-area-inset-bottom))] md:px-5 md:pb-6">
      {error ? (
        <p role="alert" className="mb-2 text-center text-[15px] text-destructive">
          {error}
        </p>
      ) : null}
      {bar()}
    </div>
  )
}
