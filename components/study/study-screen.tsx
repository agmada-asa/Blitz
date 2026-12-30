/**
 * The frame of every screen the learner answers on: one reading column that
 * scrolls, and a bar at the bottom holding the next step. The bar never moves,
 * so Check answer, Next and Restart are always under the same thumb. Used
 * inside an `AskBlitzLayout` with `fill`, which gives it the screen's height.
 */

import type { ReactNode, Ref } from "react"

import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"

/** Width shared by the column and the bar, so their edges line up. */
const COLUMN = "mx-auto w-full max-w-[720px] px-5"

/**
 * Renders the scrolling column over its bar.
 * @param label Names the page's main region.
 * @param links Small quiet actions above the buttons, such as Hint.
 * @param actions One or two `StudyButton`s, sharing the bar's width.
 * @param scopeRef The element whose keys `useQuizShortcuts` handles.
 * @param centered Puts short content in the middle of the space, for messages.
 * @param top A row above the column that stays put while it scrolls.
 */
export function StudyScreen({
  label,
  top,
  links,
  actions,
  scopeRef,
  scrollRef,
  centered = false,
  children,
}: {
  label: string
  top?: ReactNode
  links?: ReactNode
  actions?: ReactNode
  scopeRef?: Ref<HTMLDivElement>
  scrollRef?: Ref<HTMLElement>
  centered?: boolean
  children: ReactNode
}) {
  return (
    <div
      ref={scopeRef}
      data-quiz-scope={scopeRef ? "" : undefined}
      className="flex h-full min-h-0 flex-col bg-background text-foreground"
    >
      {top ? <div className={cn(COLUMN, "shrink-0 px-4 pt-4 md:px-5 md:pt-8")}>{top}</div> : null}
      <main
        ref={scrollRef}
        aria-label={label}
        className={cn(
          // A card thrown to one side doesn't make the page scroll that way.
          "min-h-0 flex-1 overflow-x-hidden overflow-y-auto",
          !top && "nav-sidebar:under-header",
          // On a tall window the bar sits just under the column, at the same height whatever is in it.
          top && actions && "md:flex-[0_1_496px]",
          centered && "grid items-center"
        )}
      >
        <div
          className={cn(
            COLUMN,
            centered ? "py-8" : top ? "px-4 pt-3 pb-4 md:px-5" : "pt-6.5 pb-8 md:pt-[min(72px,9vh)]"
          )}
        >
          {children}
        </div>
      </main>
      {links || actions ? (
        <div
          className={cn(
            COLUMN,
            // Over the app's own bar there is no edge of the screen to keep clear of; see `AskBlitzLayout`.
            "grid shrink-0 gap-1.5 px-4 pt-2 pb-[max(18px,var(--study-edge,env(safe-area-inset-bottom)))] md:gap-3 md:px-5 md:pt-3 md:pb-7.5"
          )}
        >
          {links ? <div className="flex flex-wrap justify-center gap-x-2">{links}</div> : null}
          {actions ? <div className="flex gap-2.5">{actions}</div> : null}
        </div>
      ) : null}
    </div>
  )
}

/** How soon after one press of the bar another counts as the same press. */
const DOUBLE_PRESS_MS = 400

/** When a bar button was last pressed, whichever screen it was on. */
let lastPressAt = -DOUBLE_PRESS_MS

/**
 * One of the bar's large buttons; two share the width evenly. The bar never
 * moves, so the second half of a double press would land on whatever took the
 * button's place: Show answer under Next, or Restart under Finish. It is
 * ignored, and so is Enter held down.
 */
export function StudyButton({ className, onClick, onKeyDown, ...props }: React.ComponentProps<typeof Button>) {
  return (
    <Button
      size="pill-lg"
      className={cn("min-w-0 flex-1 px-3", className)}
      onClick={(event) => {
        if (event.timeStamp - lastPressAt < DOUBLE_PRESS_MS) {
          event.preventDefault()
          return
        }
        lastPressAt = event.timeStamp
        onClick?.(event)
      }}
      onKeyDown={(event) => {
        // Other keys, such as Tab, still have to work while held.
        if (event.repeat && (event.key === "Enter" || event.key === " ")) event.preventDefault()
        onKeyDown?.(event)
      }}
      {...props}
    />
  )
}

/** A small quiet action above the bar's buttons. */
export function StudyLink({ className, ...props }: React.ComponentProps<typeof Button>) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="pill-sm"
      className={cn("text-muted-foreground hover:text-foreground", className)}
      {...props}
    />
  )
}

/** Stands in for a question while it loads. */
export function StudyLoading({ label }: { label: string }) {
  return (
    <StudyScreen label={label}>
      <div role="status" aria-label={label} className="space-y-3">
        <Skeleton className="h-5 w-44" />
        <Skeleton className="h-10 w-4/5" />
        <Skeleton className="mb-7 h-10 w-1/2" />
        <Skeleton className="h-15 w-full rounded-2xl" />
        <Skeleton className="h-15 w-full rounded-2xl" />
        <Skeleton className="h-15 w-full rounded-2xl" />
      </div>
    </StudyScreen>
  )
}

/** What a short message says, and what can be done next. */
type StudyMessageProps = {
  title: string
  detail?: ReactNode
  /** Announces the message straight away, for failures. */
  alert?: boolean
  /** The next actions. */
  children?: ReactNode
}

/** A short message in place of a question: nothing to ask, or a failure to recover from. */
export function StudyMessage({ top, ...message }: StudyMessageProps & { top?: ReactNode }) {
  return (
    <StudyScreen label={message.title} top={top} centered>
      <StudyMessageText {...message} />
    </StudyScreen>
  )
}

/** The words and buttons of a message, for a screen that is already there. */
export function StudyMessageText({
  title,
  detail,
  alert = false,
  className,
  children,
}: StudyMessageProps & { className?: string }) {
  return (
    <div
      role={alert ? "alert" : undefined}
      className={cn("grid justify-items-center pb-8 text-center", className)}
    >
      <h1 className="font-heading text-[26px] leading-tight font-semibold tracking-[-0.024em] text-balance md:text-4xl">
        {title}
      </h1>
      {detail ? (
        <p className="mt-3 max-w-[470px] text-[17px] leading-relaxed text-balance text-muted-foreground md:text-lg">
          {detail}
        </p>
      ) : null}
      {children ? <div className="mt-7 flex flex-wrap justify-center gap-2.5">{children}</div> : null}
    </div>
  )
}
