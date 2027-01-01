"use client"

/**
 * Lays out a page with its header on top and a pane that can open beside it,
 * for lessons and every page with Ask Blitz. On a computer the page scrolls in
 * its own column, so a long reply never moves it; on smaller screens the pane
 * rises over the page instead.
 *
 * The pane grows out of the window's right edge, and the header and the page
 * get narrower along with it (`app/navigation.css` has how). What is being read
 * stays at the same height.
 *
 * With the sidebar navigation the pane is a floating panel the full height of
 * the window, and the header sits beside it, as far from the pane as it is from
 * the sidebar at any width the pane is dragged to. With the logo menu the header
 * runs across the window and the pane joins it underneath.
 *
 * On Windows and Linux the window's buttons are in the top right corner, which
 * a full-height pane would leave empty beside them. So the header runs up to
 * them whether or not a pane is open, and a floating pane starts under it.
 */

import { createContext, useContext, useRef, type CSSProperties, type ReactNode, type RefObject } from "react"

import { ResizeHandle } from "@/components/ui/resize-handle"
import { SidePanelLeaving } from "@/components/ui/side-panel"
import { usePaneMotion } from "@/hooks/use-pane-motion"
import type { PaneWidth } from "@/hooks/use-pane-width"
import { cn } from "@/lib/utils"

/** The pane's narrowest width in pixels, matching `--pane` below. */
const PANE_MIN_WIDTH = 384

/** Room the page keeps beside the pane, matching `--pane`'s `100%-30rem`. */
const PAGE_MIN_WIDTH = 480

/** What a pane needs from the layout it is in. */
type PaneLayoutValue = {
  layoutRef: RefObject<HTMLDivElement | null>
  width: PaneWidth
  /** Whether the pane is on its way in or out. */
  moving: boolean
}

const PaneLayoutContext = createContext<PaneLayoutValue | null>(null)

/**
 * Renders the layout. Give it the page's height with `className`.
 * @param open Whether the pane is open. False while it is only drawn to close.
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
  const pageRef = useRef<HTMLDivElement>(null)
  const moving = usePaneMotion(open, () => pageRef.current?.firstElementChild)
  return (
    <div
      ref={layoutRef}
      data-page=""
      data-pane={open ? "open" : "closed"}
      hidden={hidden}
      className={cn(
        // Clipped and not hidden: a hidden overflow can still be scrolled by a script,
        // so going to something in the page would push the header off the top.
        "relative flex min-w-0 flex-col lg:grid lg:h-svh lg:grid-rows-[auto_auto_minmax(0,1fr)] lg:overflow-clip",
        // It follows a dragged width, but never leaves the page less than 30rem,
        // even after the window shrinks.
        "[--pane:min(max(384px,var(--side-pane-width,min(36vw,480px))),calc(100%-30rem))]",
        open ? "lg:grid-cols-[minmax(0,1fr)_var(--pane)]" : "lg:grid-cols-[minmax(0,1fr)_0px]",
        moving && "pane-moves",
        className
      )}
      style={width.width === null ? undefined : ({ "--side-pane-width": `${width.width}px` } as CSSProperties)}
    >
      {/* `contents` on a small screen, where the header sticks to the top of the whole page. */}
      {header ? (
        <div className="contents min-w-0 lg:col-start-1 lg:row-start-1 lg:block nav-menu:lg:-col-end-1 window-controls:lg:-col-end-1">
          {header}
        </div>
      ) : null}
      {notice ? (
        <div className="contents min-w-0 lg:col-start-1 lg:row-start-2 lg:block nav-menu:lg:-col-end-1">{notice}</div>
      ) : null}
      <div ref={pageRef} className="contents">
        {children}
      </div>
      <PaneLayoutContext.Provider value={{ layoutRef, width, moving }}>{pane}</PaneLayoutContext.Provider>
    </div>
  )
}

/** Classes that put the page in its column of a `PaneLayout`. */
export const PAGE_COLUMN = "min-w-0 lg:col-start-1 lg:row-start-3 lg:min-h-0"

/**
 * Renders the pane of a `PaneLayout`, which can be resized from its edge. It is
 * over the layout's second column, at its full width from the start.
 * @param leaving Whether it has been closed and is only drawn until it has gone.
 * @param children A panel made with `SidePanel`.
 */
export function SidePane({ leaving, children }: { leaving: boolean; children: ReactNode }) {
  const layout = useContext(PaneLayoutContext)
  if (!layout) throw new Error("SidePane must be used inside PaneLayout")
  const { layoutRef, width, moving } = layout
  return (
    <SidePanelLeaving value={leaving}>
      <div
        inert={leaving}
        className="contents lg:absolute lg:inset-y-0 lg:right-0 lg:row-start-3 lg:block lg:w-(--pane) nav-sidebar:lg:row-span-full nav-sidebar:lg:pt-[max(0.75rem,var(--pane-top))] nav-sidebar:lg:pr-3 nav-sidebar:lg:pb-3"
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
        <div
          data-leaving={leaving || undefined}
          data-moving={moving || undefined}
          className="contents lg:pane-growth lg:block lg:h-full"
        >
          {children}
        </div>
      </div>
      {/* With the logo menu, the line between the page and the pane. It is as far in as the page's edge. */}
      <div
        aria-hidden="true"
        className="pointer-events-none relative hidden border-l nav-menu:lg:col-start-2 nav-menu:lg:row-start-3 nav-menu:lg:block"
      />
    </SidePanelLeaving>
  )
}
