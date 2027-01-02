"use client"

/**
 * The room a file has on its own page: the whole window, from behind the page's
 * header down to behind a phone's navigation bar. One tap on the file hides both
 * bars on a phone, and another brings them back (`app/viewer.css`).
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react"

import { useNavigationStyle } from "@/components/navigation-style"
import { usePhone, useViewerState, type ViewerControls } from "@/components/viewer/viewer-context"
import { passWheel } from "@/lib/client/gestures"

/** How much of the file is covered, in pixels. */
type Covered = { top: number; bottom: number }

/** Measures an element as it is laid out, whatever it is moved by. */
function heightOf(element: Element | null | undefined): number {
  return element instanceof HTMLElement ? element.offsetHeight : 0
}

/**
 * Renders the room.
 * @param controls The file's controls, which say whether it is showing.
 * @param notice A line over the top of the file, such as that it couldn't be read.
 * @param children Draws the file, given how much of its edges is covered and what a tap on it does.
 */
export function SourceStage({
  controls,
  notice,
  children,
}: {
  controls: ViewerControls
  notice?: ReactNode
  children: (covered: Covered, onTap: () => void) => ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  const noticeRef = useRef<HTMLDivElement>(null)
  const phone = usePhone()
  // With the logo menu the header is a row of its own, which nothing passes behind.
  const behind = useNavigationStyle() === "sidebar" || phone
  const [heights, setHeights] = useState({ header: 0, bar: 0, notice: 0 })
  const [bare, setBare] = useState(false)
  // A file that fails after the bars were hidden has nothing to tap to bring them back.
  const { ready } = useViewerState(controls)
  if (bare && !ready) setBare(false)
  const hidden = bare && phone
  const hasNotice = Boolean(notice)

  useLayoutEffect(() => {
    const header = ref.current?.closest("[data-page]")?.querySelector("[data-page-header]")
    const bar = document.querySelector("[data-app-bar]")
    /** Notes how tall each part is now. */
    const measure = () => {
      const next = { header: heightOf(header), bar: heightOf(bar), notice: heightOf(noticeRef.current) }
      setHeights((now) =>
        now.header === next.header && now.bar === next.bar && now.notice === next.notice ? now : next
      )
    }
    measure()
    const observer = new ResizeObserver(measure)
    for (const part of [header, bar, noticeRef.current]) if (part) observer.observe(part)
    return () => observer.disconnect()
  }, [hasNotice])

  useEffect(() => {
    const stage = ref.current
    const header = stage?.closest("[data-page]")?.querySelector<HTMLElement>("[data-page-header]")
    return header ? passWheel(header, () => stage?.querySelector<HTMLElement>(".viewer-scroller") ?? null) : undefined
  }, [])

  useEffect(() => {
    if (!hidden) return
    const root = document.documentElement
    root.dataset.viewerBars = "hidden"
    return () => {
      delete root.dataset.viewerBars
    }
  }, [hidden])

  const onTap = useCallback(() => setBare((now) => !now), [])
  const header = behind ? heights.header : 0
  return (
    <div ref={ref} className="relative flex flex-col" style={{ marginTop: -header, height: `calc(100% + ${header}px)` }}>
      {children(hidden ? { top: 0, bottom: 0 } : { top: header + heights.notice, bottom: heights.bar }, onTap)}
      {notice ? (
        <div ref={noticeRef} hidden={hidden} className="absolute inset-x-0 z-10 bg-background px-5 py-3" style={{ top: header }}>
          {notice}
        </div>
      ) : null}
    </div>
  )
}
