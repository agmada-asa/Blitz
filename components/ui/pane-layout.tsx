"use client"

/**
 * Lays out a page with its header on top and a pane that can open beside it,
 * for lessons and every page with Ask Blitz. On a computer the page scrolls in
 * its own column, so a long reply never moves it; on smaller screens the pane
 * rises over the page instead.
 *
 * With the sidebar navigation the pane is a floating panel the full height of
 * the window, and the header sits beside it, as far from the pane as it is from
 * the sidebar at any width the pane is dragged to. With the logo menu the header
 * runs across the window and the pane joins it underneath.
 *
 * On Windows and Linux the window's buttons are in the top right corner. The
 * header stops short of them, and a floating pane, which has that corner while
 * it is open, starts under them.
 */

import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react"

import { ResizeHandle } from "@/components/ui/resize-handle"
import { SidePanelLeaving } from "@/components/ui/side-panel"
import type { PaneWidth } from "@/hooks/use-pane-width"
import { EASE_OUT, play } from "@/lib/client/motion"
import { cn } from "@/lib/utils"

/** How long the pane stays drawn as it slides away, in milliseconds. */
export const PANE_LEAVE_MS = 240

/** The pane's narrowest width in pixels, matching `--pane` below. */
const PANE_MIN_WIDTH = 384

/** Room the page keeps beside the pane, matching `--pane`'s `100%-30rem`. */
const PAGE_MIN_WIDTH = 480

/** How the pane slides, which the header's edge keeps step with. Matches the classes in `SidePane`. */
const SLIDE = {
  in: { duration: 350, easing: EASE_OUT },
  out: { duration: 220, easing: "cubic-bezier(0.4, 0, 1, 1)" },
}

/** What a pane needs from the layout it is in. */
type PaneLayoutValue = { layoutRef: RefObject<HTMLDivElement | null>; width: PaneWidth }

const PaneLayoutContext = createContext<PaneLayoutValue | null>(null)

/**
 * Moves the header's far edge along with the pane as it opens and closes. The
 * header has its new width at once, so this starts from the old one. Its width
 * is without the space it keeps at its end, which differs beside a pane.
 * @param open Whether the pane is open. Only a change in it moves the header.
 */
function useHeaderSlide(ref: RefObject<HTMLElement | null>, open: boolean): void {
  const last = useRef<{ open: boolean; width: number } | undefined>(undefined)
  // Runs after every render, so the width before a change is always a recent one.
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const header = element.querySelector("[data-page-header]")
    const width = element.clientWidth - (header ? parseFloat(getComputedStyle(header).paddingRight) : 0)
    const before = last.current
    last.current = { open, width }
    if (!before || before.open === open || before.width <= 0 || width <= 0 || before.width === width) return
    play(element, [{ marginRight: `${width - before.width}px` }, { marginRight: "0px" }], open ? SLIDE.in : SLIDE.out)
  })
}

/**
 * Renders the layout. Give it the page's height with `className`.
 * @param open Whether the pane is open. False while it is only drawn to slide away.
 * @param width The pane's dragged width.
 * @param header The page's `PageHeader`.
 * @param notice A line between the header and the page.
 * @param pane A `SidePane`, or nothing.
 * @param children The page, as one element that takes `PAGE_COLUMN`.
 */
export function PaneLayout({
  open,
  width,
  header,
  notice,
  pane,
  hidden,
  className,
  children,
}: {
  open: boolean
  width: PaneWidth
  header?: ReactNode
  notice?: ReactNode
  pane?: ReactNode
  hidden?: boolean
  className?: string
  children: ReactNode
}) {
  const layoutRef = useRef<HTMLDivElement>(null)
  const headerRef = useRef<HTMLDivElement>(null)
  useHeaderSlide(headerRef, open)
  return (
    <div
      ref={layoutRef}
      data-page=""
      hidden={hidden}
      className={cn(
        "relative flex min-w-0 flex-col lg:grid lg:h-svh lg:grid-rows-[auto_auto_minmax(0,1fr)] lg:overflow-hidden",
        // It follows a dragged width, but never leaves the page less than 30rem,
        // even after the window shrinks.
        "[--pane:min(max(384px,var(--side-pane-width,min(36vw,480px))),calc(100%-30rem))]",
        open ? "lg:grid-cols-[minmax(0,1fr)_var(--pane)]" : "lg:grid-cols-[minmax(0,1fr)]",
        className
      )}
      style={width.width === null ? undefined : ({ "--side-pane-width": `${width.width}px` } as CSSProperties)}
    >
      {/* `contents` on a small screen, where the header sticks to the top of the whole page. */}
      {header ? (
        <div
          ref={headerRef}
          className={cn(
            "contents min-w-0 lg:col-start-1 lg:row-start-1 lg:block nav-menu:lg:-col-end-1",
            open && "nav-sidebar:lg:[--header-end:0px]"
          )}
        >
          {header}
        </div>
      ) : null}
      {notice ? (
        <div className="contents min-w-0 lg:col-start-1 lg:row-start-2 lg:block nav-menu:lg:-col-end-1">{notice}</div>
      ) : null}
      {children}
      <PaneLayoutContext.Provider value={{ layoutRef, width }}>{pane}</PaneLayoutContext.Provider>
    </div>
  )
}

/** Classes that put the page in its column of a `PaneLayout`. */
export const PAGE_COLUMN = "min-w-0 lg:col-start-1 lg:row-start-3 lg:min-h-0"

/**
 * Renders the pane of a `PaneLayout`, which slides in from the right and can be
 * resized from its edge.
 * @param leaving Whether it has been closed and is only drawn to slide away.
 * @param children A panel made with `SidePanel`.
 */
export function SidePane({ leaving, children }: { leaving: boolean; children: ReactNode }) {
  const layout = useContext(PaneLayoutContext)
  if (!layout) throw new Error("SidePane must be used inside PaneLayout")
  const { layoutRef, width } = layout
  return (
    <SidePanelLeaving value={leaving}>
      <div
        inert={leaving}
        className={cn(
          "contents lg:row-start-3 lg:block lg:min-h-0 lg:min-w-0 nav-sidebar:lg:row-span-full nav-sidebar:lg:pt-[max(0.75rem,var(--pane-top))] nav-sidebar:lg:pr-3 nav-sidebar:lg:pb-3",
          leaving
            ? "lg:absolute lg:inset-y-0 lg:right-0 lg:w-(--pane) lg:animate-out lg:duration-220 lg:ease-in lg:fill-mode-forwards lg:slide-out-to-right"
            : "lg:relative lg:col-start-2 lg:animate-in lg:duration-350 lg:ease-out lg:slide-in-from-right"
        )}
      >
        {/* Only the pane beside the page resizes; on smaller screens it is a dialog. */}
        <ResizeHandle
          label="Resize side panel"
          min={PANE_MIN_WIDTH}
          max={() => (layoutRef.current?.clientWidth ?? window.innerWidth) - PAGE_MIN_WIDTH}
          onResize={width.resize}
          onResizeEnd={width.save}
          onReset={width.reset}
          className="hidden lg:block"
        />
        {children}
      </div>
    </SidePanelLeaving>
  )
}
