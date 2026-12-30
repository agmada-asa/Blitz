/**
 * The one content column every page sits in: the Library, project pages,
 * exams, Notifications and Settings. Sharing it keeps titles, lists and
 * actions at the same position and size as the learner moves between pages.
 * Lists use `PageList` rows divided by lines, never cards inside cards.
 */

import type { ComponentProps, ReactNode } from "react"

import { LiveList } from "@/components/motion/live-list"
import { PageTransition } from "@/components/motion/page-transition"
import { cn } from "@/lib/utils"

/** Width of the column: `wide` for browsing, `narrow` for reading and forms. */
type PageWidth = "wide" | "narrow"

/**
 * Renders a page's `<main>` landmark in the shared column, which slides in as
 * the page opens. Extra classes add to the column, for example spacing between
 * sections.
 * @param step The page's place among tabs that share one address. Give each a
 *   `key` too, so the change between them is a new page.
 * @param topmost Set on a page with no `PageHeader`, which starts at the top of the window.
 */
export function PageContainer({
  className,
  width = "wide",
  step,
  topmost = false,
  ...props
}: ComponentProps<"main"> & { width?: PageWidth; step?: number; topmost?: boolean }) {
  return (
    <>
      {topmost ? <WindowTop /> : null}
      <PageTransition step={step}>
        <main
          className={cn(
            "mx-auto w-full px-5 pt-7 pb-12 text-foreground md:px-8 md:pt-13 md:pb-22",
            // Clear of the logo's menu, which has the corner to itself.
            topmost && "nav-menu:pt-21",
            width === "narrow" ? "max-w-[784px]" : "max-w-[960px]",
            className
          )}
          {...props}
        />
      </PageTransition>
    </>
  )
}

/**
 * Looks after the top of the window on a page without a header. The app's
 * window is moved by the empty space above the page. Under the logo's menu, and
 * the window's buttons on Windows and Linux, the page fades out as it scrolls
 * by, where the window is too narrow for the page to pass beside them.
 */
function WindowTop() {
  return (
    <>
      <div data-window-drag="" className="absolute inset-x-0 top-0 hidden h-12 md:block" />
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 top-0 z-30 hidden h-16 bg-linear-to-b from-background from-60% to-transparent nav-menu:max-[72.5rem]:block nav-sidebar:window-controls:h-[calc(var(--controls-height)-12px)] nav-sidebar:window-controls:from-75% window-controls:md:max-[78rem]:block"
      />
    </>
  )
}

/** The page's own title, at the one size every page uses. */
export function PageTitle({ className, ...props }: ComponentProps<"h1">) {
  return (
    <h1
      className={cn(
        "font-heading text-[30px] leading-[1.1] font-semibold tracking-[-0.028em] text-balance break-words md:text-[40px]",
        className
      )}
      {...props}
    />
  )
}

/** The quieter line under a page title. */
export function PageLead({ className, ...props }: ComponentProps<"p">) {
  return (
    <p
      className={cn("mt-2.5 text-base leading-normal text-pretty text-muted-foreground md:text-lg", className)}
      {...props}
    />
  )
}

/**
 * A section's heading with its actions on the right.
 * @param first Drops the space above, for a section at the top of the page.
 */
export function SectionHeading({
  id,
  children,
  actions,
  first = false,
  className,
}: {
  id?: string
  children: ReactNode
  actions?: ReactNode
  first?: boolean
  className?: string
}) {
  return (
    <div
      data-section-heading=""
      className={cn(
        "mb-2.5 flex min-h-11 items-center gap-2",
        first ? "mt-0" : "mt-9.5 md:mt-13",
        className
      )}
    >
      <h2
        id={id}
        className="mr-auto min-w-0 font-heading text-xl font-semibold tracking-[-0.015em] md:text-[22px]"
      >
        {children}
      </h2>
      {actions}
    </div>
  )
}

/** A list whose rows are divided by thin lines, and open and close as they come and go. */
export function PageList({ className, ...props }: ComponentProps<"ul">) {
  return <LiveList className={cn("divide-y divide-border", className)} {...props} />
}

/**
 * One row of a `PageList`: a title and a quieter line under it, between an
 * optional leading mark and the row's own actions.
 */
export function PageRow({
  lead,
  title,
  detail,
  actions,
  children,
  className,
}: {
  lead?: ReactNode
  title: ReactNode
  detail?: ReactNode
  actions?: ReactNode
  /** Extra content under the row's text, such as an error. */
  children?: ReactNode
  className?: string
}) {
  return (
    <li className={cn("flex min-h-17 items-center gap-3 py-2.5 md:gap-3.5", className)}>
      {lead}
      <div className="min-w-0 flex-1">
        <div className="text-base leading-snug font-medium break-words md:text-[17px]">{title}</div>
        {detail ? (
          <div className="mt-0.5 text-[15px] leading-snug break-words text-muted-foreground">{detail}</div>
        ) : null}
        {children}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-1.5">{actions}</div> : null}
    </li>
  )
}

/** One quiet sentence where a list would be, when it has nothing in it. */
export function EmptyNote({ className, ...props }: ComponentProps<"p">) {
  return <p className={cn("py-5 text-base text-muted-foreground", className)} {...props} />
}

/** A centred message with its next action, for a page that has nothing to show yet. */
export function EmptyPage({
  title,
  detail,
  children,
  headingLevel = "h1",
}: {
  title: string
  detail?: ReactNode
  children?: ReactNode
  headingLevel?: "h1" | "h2"
}) {
  const Heading = headingLevel
  return (
    <div className="flex min-h-[55svh] flex-col items-center justify-center px-5 py-12 text-center text-foreground">
      <Heading className="font-heading text-[26px] leading-tight font-semibold tracking-[-0.024em] text-balance md:text-4xl">
        {title}
      </Heading>
      {detail ? (
        <div className="mt-3 max-w-md text-[17px] leading-relaxed text-pretty text-muted-foreground">{detail}</div>
      ) : null}
      {children ? <div className="mt-7 flex flex-wrap justify-center gap-2">{children}</div> : null}
    </div>
  )
}
