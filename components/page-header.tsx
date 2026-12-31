"use client"

/**
 * The one header every page inside a project, a unit or Settings has: a way
 * back, the page's title, its tabs or clock in the middle, and Ask Blitz and
 * the page's menu on the right, and its progress along the bottom. On a phone
 * the middle drops to its own row. Sharing it keeps leaving, asking and moving
 * between a page's parts in the same place everywhere.
 */

import Link from "next/link"
import { useSyncExternalStore, type MouseEvent, type ReactNode, type Ref } from "react"

import { BlitzLogo } from "@/components/blitz-logo"
import { useHeaderArrival } from "@/components/motion/page-transition"
import { SlidingPill } from "@/components/motion/sliding-pill"
import type { BarSegment } from "@/components/progress/progress-path"
import { NO_READING, type ReadingProgress } from "@/components/progress/use-reading-progress"
import { Button } from "@/components/ui/button"
import { CutText } from "@/components/ui/cut-text"
import { ArrowLeftIcon } from "@/components/ui/icon"
import { Skeleton } from "@/components/ui/skeleton"
import { rememberEverything } from "@/lib/client/motion"
import { cn } from "@/lib/utils"

/** Where the header's back arrow goes, and what it says to screen readers. */
export type HeaderBack = { href: string; label: string }

/** Props for the page header. */
type PageHeaderProps = {
  /** Where the arrow leads; omit on a top-level page such as Settings. */
  back?: HeaderBack
  title: ReactNode
  /** Makes the title the page's `<h1>`, for pages with no larger heading of their own. */
  titleAsHeading?: boolean
  /** A short quiet note after the title, such as today's XP. */
  meta?: ReactNode
  /** Tabs, a filter or a clock, centred on a computer and on its own row on a phone. */
  center?: ReactNode
  /** Keeps a small centre item, such as a clock, on the first row on a phone too. */
  centerInline?: boolean
  /** Buttons on the right: Ask Blitz, then the page's menu. */
  actions?: ReactNode
  /** The progress line's segments; an empty line is drawn without any. */
  progress?: BarSegment[]
  /** Fills the segments as the page is scrolled, in place of their own `fill`. */
  reading?: ReadingProgress
  /** Called with a segment's key when it is pressed; the line is plain without it. */
  onSegment?: (key: string) => void
}

/** Renders the header, which stays at the top while the page scrolls. */
export function PageHeader({
  back,
  title,
  titleAsHeading = false,
  meta,
  center,
  centerInline = false,
  actions,
  progress = [],
  reading,
  onSegment,
}: PageHeaderProps) {
  const Title = titleAsHeading ? "h1" : "p"
  return (
    <HeaderFrame segments={progress} reading={reading} onSegment={onSegment}>
      <div
        className={cn(
          "group/row grid min-h-14 items-center gap-x-2 pr-2 pl-1 md:h-16 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] md:gap-x-4 md:pr-4 md:pl-2.5",
          "nav-menu:pr-[calc(1rem+var(--header-end))] nav-menu:pl-17 nav-sidebar:h-13.5 nav-sidebar:min-h-0 nav-sidebar:pr-1.75 nav-sidebar:pl-1.5",
          // Where the middle would leave the title too little room, it moves over to the buttons.
          "md:@max-[64rem]/header:grid-cols-[minmax(0,1fr)_auto_auto] md:has-[nav>a:nth-child(5)]:@max-[76rem]/header:grid-cols-[minmax(0,1fr)_auto_auto]",
          centerInline
            ? "grid-cols-[minmax(0,1fr)_auto_auto]"
            : "grid-cols-[minmax(0,1fr)_auto]"
        )}
      >
        <div className={cn("flex min-h-12 min-w-0 items-center gap-1", !back && "pl-4 md:pl-3.5 nav-menu:pl-1")}>
          {back ? (
            <Button asChild variant="ghost" className="size-11 shrink-0 rounded-full">
              <Link href={back.href} aria-label={`Back to ${back.label}`} title={back.label}>
                <ArrowLeftIcon aria-hidden="true" className="size-5" />
              </Link>
            </Button>
          ) : null}
          <Title
            className={cn(
              "min-w-0 text-[17px] font-semibold md:text-base",
              typeof title !== "string" && "truncate",
              // Beside a wide pane there is only room for its first letters, which say nothing.
              "md:@max-[28rem]/header:sr-only md:group-has-[nav>a:nth-child(5)]/row:@max-[37rem]/header:sr-only"
            )}
          >
            {typeof title === "string" ? <CutText text={title} /> : title}
          </Title>
          {meta ? (
            <div className="ml-1.5 shrink-0 text-sm text-muted-foreground md:@max-[38rem]/header:hidden">{meta}</div>
          ) : null}
        </div>
        {center ? (
          <div
            className={cn(
              "flex min-w-0 justify-center",
              !centerInline && "order-last col-span-full px-2.5 pb-2.5 md:order-none md:col-span-1 md:p-0"
            )}
          >
            {center}
          </div>
        ) : (
          <span aria-hidden="true" className="hidden md:block" />
        )}
        <div className="flex shrink-0 items-center justify-end gap-1">{actions}</div>
      </div>
    </HeaderFrame>
  )
}

/**
 * The header's shape and place, around its row and progress. With the sidebar
 * navigation it floats over the page: a rounded bar whose bottom edge is
 * the progress. A page that scrolls in a part of its own puts that part behind
 * it with `nav-sidebar:under-header`. Otherwise it runs edge to edge over the progress line. What is
 * inside it folds by the header's own width (`@container/header`), which a pane
 * beside it changes, and not the window's.
 */
function HeaderFrame({
  segments,
  reading,
  onSegment,
  children,
}: {
  segments: BarSegment[]
  reading?: ReadingProgress
  onSegment?: (key: string) => void
  children: ReactNode
}) {
  const barRef = useHeaderArrival<HTMLDivElement>()
  return (
    <header
      data-page-header=""
      className={cn(
        "sticky top-0 z-30 shrink-0 bg-background text-foreground",
        // The page passes behind the bar and shows around it, so only the bar takes presses.
        "nav-sidebar:pointer-events-none nav-sidebar:bg-transparent nav-sidebar:pl-(--page-gap) nav-sidebar:pr-[max(var(--page-gap),calc(var(--header-end)+12px))] nav-sidebar:pt-3 nav-sidebar:pb-1.5"
      )}
    >
      <div
        ref={barRef}
        // The What's new tour points at the line, so not at a header that hasn't got one yet.
        data-tour={segments.length ? "header" : undefined}
        className="@container/header relative nav-sidebar:pointer-events-auto nav-sidebar:rounded-full nav-sidebar:floating"
      >
        {children}
        <ProgressLine segments={segments} reading={reading} onSegment={onSegment} />
      </div>
    </header>
  )
}

/** Stands in for a header while its page loads. */
export function PageHeaderSkeleton() {
  return (
    <HeaderFrame segments={[]}>
      <div className="flex h-14 items-center px-5 md:h-16 nav-menu:pl-19 nav-sidebar:h-13.5">
        <Skeleton className="h-5 w-40" />
      </div>
    </HeaderFrame>
  )
}

/** Writes a share from 0 to 1 as a width. */
function widthOf(share: number): string {
  return `${Number((Math.min(1, Math.max(0, share)) * 100).toFixed(2))}%`
}

/**
 * The thin line along a header, one segment per unit, section, question or
 * card. The colour is what the learner has been through, a pale form of it is
 * what is there and waiting, and grey is what doesn't exist yet. Decorative: pressing a segment is a shortcut to something the page
 * also offers as an ordinary control, so it stays out of the tab order. Its
 * place in a floating header is `.header-progress` in `app/navigation.css`.
 */
function ProgressLine({
  segments,
  reading,
  onSegment,
}: {
  segments: BarSegment[]
  reading?: ReadingProgress
  onSegment?: (key: string) => void
}) {
  const { subscribe, read } = reading ?? NO_READING
  const shares = useSyncExternalStore(subscribe, read, NO_READING.read)
  return (
    <div
      aria-hidden="true"
      className={cn(
        "header-progress flex h-[3px]",
        segments.length > 24 ? "gap-px" : "gap-1",
        // The line also divides a header from the page, which a floating one doesn't need.
        !segments.length && "nav-sidebar:hidden"
      )}
    >
      {(segments.length ? segments : [{ key: "none", fill: 0 }]).map((segment: BarSegment) => {
        const tone = segment.tone ?? "bg-brand"
        const fill = reading ? (shares.get(segment.key) ?? 0) : segment.fill
        const there = segment.there ?? fill
        return (
          <span
            key={segment.key}
            title={segment.title}
            onClick={onSegment ? () => onSegment(segment.key) : undefined}
            className={cn(
              "relative flex-1 bg-muted",
              // The line is too thin to press, so its target reaches above and below it.
              onSegment && [
                "cursor-pointer after:absolute after:inset-x-0 after:-inset-y-1.5",
                // A finger needs more. It reaches down, away from the header's buttons.
                "pointer-coarse:after:-bottom-4",
                "nav-sidebar:after:pointer-events-auto nav-sidebar:after:top-auto nav-sidebar:after:h-3",
              ]
            )}
          >
            {/* The page's colour behind it keeps the pale form the same over the grey. */}
            <span
              className="absolute inset-y-0 left-0 bg-background transition-[width] duration-500 ease-out motion-reduce:transition-none"
              style={{ width: widthOf(there) }}
            >
              <span
                className={cn(
                  "block h-full opacity-42 transition-[background-color] duration-500 ease-out motion-reduce:transition-none dark:opacity-55",
                  tone
                )}
              />
            </span>
            <span
              className={cn(
                "absolute inset-y-0 left-0 duration-500 ease-out motion-reduce:transition-none",
                // Easing after the page as it scrolls would only make the line late.
                reading ? "transition-[background-color]" : "transition-[width,background-color]",
                tone
              )}
              style={{ width: widthOf(Math.min(fill, there)) }}
            />
          </span>
        )
      })}
    </div>
  )
}

/** One tab in a header. */
export type HeaderTab = {
  value: string
  label: string
  href: string
  /** Stands in for the label where the row is narrow. Give every tab in a row one, or none. */
  icon?: ReactNode
  /** A small mark after the label, such as a playing indicator. */
  mark?: ReactNode
}

/** The size of a tab's icon: larger on a phone, where it stands alone. */
export const TAB_ICON_CLASS = "size-5.5 shrink-0 md:size-4.5"

/**
 * Classes for a row of tabs with icons. Where there's room every tab shows its
 * icon and name. On a phone or a narrow window only the open tab is named, and
 * its name slides open as its page shows.
 *
 * The two sets differ only in the header width that fits every name beside the
 * page's title and buttons, spelt out in full because Tailwind reads class
 * names from the source.
 */
const ICON_TABS = {
  /** Up to four tabs, named in a header from 832px wide. */
  few: {
    tab: "@min-[52rem]/header:w-auto @min-[52rem]/header:px-3.5",
    name: "@min-[52rem]/header:ml-2 @min-[52rem]/header:grid-cols-[1fr] @min-[52rem]/header:opacity-100",
    opening:
      "@min-[52rem]/header:starting:ml-2 @min-[52rem]/header:starting:grid-cols-[1fr] @min-[52rem]/header:starting:opacity-100",
  },
  /** Five or six tabs, named from 992px. */
  many: {
    tab: "@min-[62rem]/header:w-auto @min-[62rem]/header:px-3.5",
    name: "@min-[62rem]/header:ml-2 @min-[62rem]/header:grid-cols-[1fr] @min-[62rem]/header:opacity-100",
    opening:
      "@min-[62rem]/header:starting:ml-2 @min-[62rem]/header:starting:grid-cols-[1fr] @min-[62rem]/header:starting:opacity-100",
  },
}

/** Frames to wait for a tab's page to show, about a second. */
const MAX_FOCUS_FRAMES = 60

/**
 * Moves focus to a tab once its page is showing. Pages that stay loaded each
 * have their own copy of the header, so the link that was pressed is hidden
 * along with its page and would take focus with it.
 * @param href The tab's address.
 */
function focusShownTab(href: string): void {
  let frames = 0
  /** Looks again each frame until the new page has replaced the old one. */
  function look(): void {
    const shown = [...document.querySelectorAll<HTMLAnchorElement>('nav a[aria-current="page"]')].find(
      (link) => link.getAttribute("href") === href && link.getClientRects().length > 0
    )
    if (shown) shown.focus({ preventScroll: true })
    else if (++frames < MAX_FOCUS_FRAMES) requestAnimationFrame(look)
  }
  requestAnimationFrame(look)
}

/**
 * The pill of tabs in a header. Each tab is a link, so the browser's back
 * button works and a reload stays on the same tab. Tabs with icons shorten to
 * them where the row is narrow; the name stays in the link for screen readers.
 * @param label What the tabs belong to, for screen readers.
 * @param current The selected tab's value.
 * @param shallow Changes the address without asking the server for the page
 *   again, for tabs whose page is already loaded.
 */
export function HeaderTabs({
  label,
  tabs,
  current,
  shallow = false,
}: {
  label: string
  tabs: readonly HeaderTab[]
  current: string
  shallow?: boolean
}) {
  /** Switches tab in place, leaving modified clicks to the browser. */
  function onClick(event: MouseEvent<HTMLAnchorElement>, href: string): void {
    if (!shallow || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    rememberEverything()
    window.history.pushState(null, "", href)
    // Pressed from the keyboard, which reports no clicks.
    if (event.detail === 0) focusShownTab(href)
  }
  const sizes = tabs.length > 4 ? ICON_TABS.many : ICON_TABS.few
  return (
    <nav aria-label={label} className="flex w-full rounded-full bg-muted p-1 md:w-auto nav-sidebar:bg-transparent">
      {tabs.map((tab) => {
        const open = tab.value === current
        return (
          <Link
            key={tab.value}
            href={tab.href}
            scroll={!shallow}
            aria-current={open ? "page" : undefined}
            title={tab.icon ? tab.label : undefined}
            onClick={(event) => onClick(event, tab.href)}
            className={cn(
              "relative isolate flex min-w-0 items-center justify-center rounded-full text-[15px] font-medium whitespace-nowrap focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none md:h-9 md:flex-none",
              tab.icon
                ? [
                    "h-10 transition-[color,flex-grow] duration-400 ease-out motion-reduce:transition-none",
                    open ? "flex-[2.9_1_0%] starting:grow md:px-4" : "flex-1 md:w-11",
                    sizes.tab,
                  ]
                : "h-9.5 flex-1 gap-2 px-1 transition-colors md:min-w-22 md:px-4.5",
              open ? "text-foreground" : "text-muted-foreground hover:text-foreground"
            )}
          >
            {open ? <SlidingPill group={`tabs:${label}`} /> : null}
            {tab.icon ? (
              <>
                {tab.icon}
                <span
                  className={cn(
                    "grid transition-[grid-template-columns,margin,opacity] duration-400 ease-out motion-reduce:transition-none",
                    open
                      ? [
                          "ml-2 grid-cols-[1fr] starting:ml-0 starting:grid-cols-[0fr] starting:opacity-0",
                          sizes.opening,
                        ]
                      : ["grid-cols-[0fr] opacity-0", sizes.name]
                  )}
                >
                  <span className="min-w-0 overflow-hidden">{tab.label}</span>
                </span>
              </>
            ) : (
              tab.label
            )}
            {tab.mark}
          </Link>
        )
      })}
    </nav>
  )
}

/**
 * The header's Ask Blitz button, lit while its pane is open.
 * @param open Whether the pane is open.
 * @param onClick Opens or closes the pane; receives the button, which takes focus back.
 * @param ref The button, for a page that also opens the pane some other way.
 */
export function AskBlitzButton({
  open,
  onClick,
  ref,
}: {
  open: boolean
  onClick: (trigger: HTMLElement) => void
  ref?: Ref<HTMLButtonElement>
}) {
  return (
    <Button
      ref={ref}
      type="button"
      variant="secondary"
      aria-label="Ask Blitz"
      aria-pressed={open}
      onClick={(event) => onClick(event.currentTarget)}
      className={cn(
        "size-11 rounded-full p-0 text-[15px] md:h-10 md:@min-[44rem]/header:w-auto md:@min-[44rem]/header:gap-2 md:@min-[44rem]/header:px-4",
        open
          ? "bg-brand/18 text-brand hover:bg-brand/25 aria-pressed:text-brand"
          : "max-md:bg-transparent"
      )}
    >
      <BlitzLogo mono size={18} className="size-4.5 text-brand" />
      <span className="hidden md:@min-[44rem]/header:inline">Ask Blitz</span>
    </Button>
  )
}
