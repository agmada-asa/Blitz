"use client"

/**
 * The one header every page inside a project, a unit or Settings has: a way
 * back, the page's title, its tabs or clock in the middle, and Ask Blitz and
 * the page's menu on the right, over a single thin progress line. On a phone
 * the middle drops to its own row. Sharing it keeps leaving, asking and moving
 * between a page's parts in the same place everywhere.
 */

import Link from "next/link"
import type { MouseEvent, ReactNode, Ref } from "react"

import { BlitzLogo } from "@/components/blitz-logo"
import { SlidingPill } from "@/components/motion/sliding-pill"
import type { BarSegment } from "@/components/progress/progress-path"
import { Button } from "@/components/ui/button"
import { ArrowLeftIcon } from "@/components/ui/icon"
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
  onSegment,
}: PageHeaderProps) {
  const Title = titleAsHeading ? "h1" : "p"
  return (
    <header data-page-header="" className="sticky top-0 z-30 shrink-0 bg-background text-foreground">
      <div
        className={cn(
          "grid min-h-14 items-center gap-x-2 pr-2 pl-1 md:h-16 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] md:gap-x-4 md:pr-4 md:pl-2.5",
          centerInline
            ? "grid-cols-[minmax(0,1fr)_auto_auto]"
            : "grid-cols-[minmax(0,1fr)_auto]"
        )}
      >
        <div className={cn("flex min-h-12 min-w-0 items-center gap-1", !back && "pl-4 md:pl-3.5")}>
          {back ? (
            <Button asChild variant="ghost" className="size-11 shrink-0 rounded-full">
              <Link href={back.href} aria-label={`Back to ${back.label}`} title={back.label}>
                <ArrowLeftIcon aria-hidden="true" className="size-5" />
              </Link>
            </Button>
          ) : null}
          <Title className="min-w-0 truncate text-[17px] font-semibold md:text-base">{title}</Title>
          {meta ? <div className="ml-1.5 shrink-0 text-sm text-muted-foreground">{meta}</div> : null}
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
      <ProgressLine segments={progress} onSegment={onSegment} />
    </header>
  )
}

/**
 * The thin line under a header, one segment per unit, section, question or
 * card. Decorative: pressing a segment is a shortcut to something the page
 * also offers as an ordinary control, so it stays out of the tab order.
 */
function ProgressLine({
  segments,
  onSegment,
}: {
  segments: BarSegment[]
  onSegment?: (key: string) => void
}) {
  return (
    <div aria-hidden="true" className={cn("flex h-[3px]", segments.length > 24 ? "gap-px" : "gap-1")}>
      {(segments.length ? segments : [{ key: "none", fill: 0 }]).map((segment: BarSegment) => (
        <span
          key={segment.key}
          title={segment.title}
          onClick={onSegment ? () => onSegment(segment.key) : undefined}
          className={cn(
            "relative flex-1 bg-muted",
            // The line is too thin to press, so its target reaches above and below it.
            onSegment && "cursor-pointer after:absolute after:inset-x-0 after:-inset-y-1.5"
          )}
        >
          <span
            className={cn(
              "absolute inset-y-0 left-0 transition-[width,background-color] duration-500 ease-out motion-reduce:transition-none",
              segment.tone ?? "bg-brand"
            )}
            style={{ width: `${Math.round(Math.min(1, Math.max(0, segment.fill)) * 100)}%` }}
          />
        </span>
      ))}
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
 * The two sets differ only in the window width that fits every name beside the
 * page's title and buttons, spelt out in full because Tailwind reads class
 * names from the source.
 */
const ICON_TABS = {
  /** Up to four tabs, named from 1024px. */
  few: {
    tab: "lg:w-auto lg:px-3.5",
    name: "lg:ml-2 lg:grid-cols-[1fr] lg:opacity-100",
    opening: "lg:starting:ml-2 lg:starting:grid-cols-[1fr] lg:starting:opacity-100",
  },
  /** Five or six tabs, named from 1120px. In rem, as a px width would sort before `md` and lose to it. */
  many: {
    tab: "min-[70rem]:w-auto min-[70rem]:px-3.5",
    name: "min-[70rem]:ml-2 min-[70rem]:grid-cols-[1fr] min-[70rem]:opacity-100",
    opening:
      "min-[70rem]:starting:ml-2 min-[70rem]:starting:grid-cols-[1fr] min-[70rem]:starting:opacity-100",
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
    <nav aria-label={label} className="flex w-full rounded-full bg-muted p-1 md:w-auto">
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
        "size-11 rounded-full p-0 text-[15px] md:h-10 md:w-auto md:gap-2 md:px-4",
        open
          ? "bg-brand/18 text-brand hover:bg-brand/25 aria-pressed:text-brand"
          : "max-md:bg-transparent"
      )}
    >
      <BlitzLogo mono size={18} className="size-4.5 text-brand" />
      <span className="hidden md:inline">Ask Blitz</span>
    </Button>
  )
}
