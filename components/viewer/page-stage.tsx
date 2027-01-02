"use client"

/**
 * Shows a document's pages, slides or picture: scrolled one under another,
 * zoomed with a pinch, and all laid out at once after pinching out past that.
 * It draws only the pages near the window, so a whole textbook moves as easily
 * as a handout. `lib/client/page-stage.ts` does the moving, and the view that
 * uses this one draws what is on each page.
 */

import { memo, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react"

import { Button } from "@/components/ui/button"
import { AllPagesIcon, FileIcon } from "@/components/ui/icon"
import { BARS_MS, useViewerRoom } from "@/components/viewer/viewer-context"
import { play } from "@/lib/client/motion"
import { PageStage, type StageState } from "@/lib/client/page-stage"
import { cn } from "@/lib/utils"
import { clamp } from "@/lib/viewer/page-layout"

/** How long the page number stays after scrolling, in milliseconds. */
const LABEL_MS = 1_100

/** Draws what is on a page, given its number from 0. */
type DrawPage = (page: number, stage: PageStage) => ReactNode

/**
 * Renders the pages.
 * @param aspects Each page's height over its width, as far as it is known. Read once.
 * @param kind What one of them is called.
 * @param picture The natural width of a picture, which is fitted whole.
 * @param start The page to open at, from 0. Otherwise it is the one the viewer was asked for.
 * @param children Draws a page. Keep it the same between renders, or every page is drawn again.
 */
export function PageStageView({
  aspects,
  kind = "Page",
  picture,
  start,
  children,
}: {
  aspects: readonly number[]
  kind?: "Page" | "Slide" | "Picture"
  picture?: number
  start?: number
  children: DrawPage
}) {
  const { controls, place, top, bottom, narrow, phone, onTap } = useViewerRoom()
  const boxRef = useRef<HTMLDivElement>(null)
  const sheetRef = useRef<HTMLDivElement>(null)
  const labelRef = useRef<HTMLDivElement>(null)
  /** Where to open. It follows the learner, for when the page is hidden and shown again. */
  const count = aspects.length
  const [left] = useState(() => controls.pageLeft(place.visit))
  const first = clamp(left === undefined ? (start ?? (place.page ?? 1) - 1) : left - 1, 0, count - 1)
  const startRef = useRef(first)
  const stageRef = useRef<PageStage | null>(null)
  const [stage, setStage] = useState<PageStage | null>(null)
  const [pages, setPages] = useState<readonly number[]>([])
  const [{ page, all }, setView] = useState({ page: first, all: false })

  const tapped = useEffectEvent(() => onTap())

  /** Keeps what is shown around the pages in step with them. */
  const follow = useEffectEvent((next: StageState) => {
    startRef.current = next.page
    controls.scaled(next.scale)
    controls.reading(place.visit, next.page + 1)
    // A page stops being a button outside the grid, so it can't keep the keyboard.
    if (!next.all && sheetRef.current?.contains(document.activeElement)) boxRef.current?.focus({ preventScroll: true })
    setView((now) => (now.page === next.page && now.all === next.all ? now : { page: next.page, all: next.all }))
  })

  /** Makes the stage once there is room for it, and tells it of changes to that room. */
  const measure = useEffectEvent(() => {
    const box = boxRef.current
    const sheet = sheetRef.current
    // A tab that isn't showing has no size.
    if (!box?.clientWidth || !box.clientHeight || !sheet) return
    const shape = { width: box.clientWidth, height: box.clientHeight, top, bottom, phone, narrow, picture }
    if (stageRef.current) return stageRef.current.setShape(shape)
    let labelTimer: ReturnType<typeof setTimeout> | undefined
    stageRef.current = new PageStage(box, sheet, {
      aspects,
      shape,
      page: startRef.current,
      left: left !== undefined,
      onPages: setPages,
      onState: follow,
      onScrolled: () => {
        const label = labelRef.current
        if (!label) return
        label.dataset.shown = "true"
        clearTimeout(labelTimer)
        labelTimer = setTimeout(() => delete label.dataset.shown, LABEL_MS)
      },
      onTap: tapped,
    })
    setStage(stageRef.current)
  })

  useLayoutEffect(() => {
    const box = boxRef.current
    if (!box) return
    measure()
    const observer = new ResizeObserver(() => measure())
    observer.observe(box)
    return () => {
      observer.disconnect()
      stageRef.current?.stop()
      stageRef.current = null
      setStage(null)
      setPages([])
    }
  }, [])

  const topRef = useRef(top)
  useLayoutEffect(() => {
    const moved = top - topRef.current
    topRef.current = top
    if (!stageRef.current) return
    const atTop = (boxRef.current?.scrollTop ?? 1) < 2
    measure()
    // At the very top, the first page moves along with the header as a tap hides it.
    if (moved && atTop && sheetRef.current)
      play(sheetRef.current, [{ transform: `translateY(${-moved}px)` }, { transform: "none" }], { duration: BARS_MS })
  }, [top, bottom, phone, narrow])

  useEffect(() => {
    if (!stage) return
    return controls.attach({
      zoomTo: (scale) => stage.zoomTo(scale),
      ...(count > 1 ? { pages: count, openPage: (number: number) => stage.open(number - 1) } : {}),
      back: () => {
        if (!stage.all) return false
        stage.toggleAll()
        return true
      },
    })
  }, [stage, controls, count])

  const button = all ? "Back to reading" : `All ${kind.toLowerCase()}s`
  return (
    <div className="absolute inset-0">
      <div
        ref={boxRef}
        // Named and focusable, so the arrow keys scroll it.
        tabIndex={0}
        role="region"
        aria-label={kind === "Picture" ? "Picture" : `${kind}s`}
        className="viewer-scroller"
        onDoubleClick={(event) => {
          // On words, a double click selects one.
          if (!stage || stage.moving || (event.target as Element).closest("[data-words] span")) return
          const box = event.currentTarget.getBoundingClientRect()
          stage.toggleZoom(event.clientX - box.left, event.clientY - box.top)
        }}
      >
        <div ref={sheetRef} className="relative">
          {stage
            ? pages.map((number) => (
                <StagePage key={number} stage={stage} page={number} name={`${kind} ${number + 1}`} pressable={all}>
                  {children}
                </StagePage>
              ))
            : null}
        </div>
      </div>
      {count > 1 ? (
        <div className="viewer-controls">
          <div
            ref={labelRef}
            className={cn("viewer-label floating flex h-9 items-center rounded-full px-4 text-[15px] tabular-nums", all && "invisible")}
          >
            <span>
              {page + 1} <span className="text-muted-foreground">of {count}</span>
            </span>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-pill"
            className="floating absolute right-4 bottom-0 text-muted-foreground hover:text-foreground md:right-5"
            aria-label={button}
            title={button}
            onClick={() => stage?.toggleAll()}
          >
            {all ? <FileIcon aria-hidden="true" /> : <AllPagesIcon aria-hidden="true" />}
          </Button>
        </div>
      ) : null}
    </div>
  )
}

/** One page's place on the stage. In the grid it is a button that goes to the page. */
const StagePage = memo(function StagePage({
  stage,
  page,
  name,
  pressable,
  children,
}: {
  stage: PageStage
  page: number
  name: string
  pressable: boolean
  children: DrawPage
}) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    stage.adopt(page, ref.current)
    return () => stage.adopt(page, null)
  }, [stage, page])
  /** Goes to this page. */
  const open = () => stage.open(page)
  return (
    <div
      ref={ref}
      data-page={page}
      className="viewer-page"
      aria-label={pressable ? `Go to ${name.toLowerCase()}` : name}
      {...(pressable
        ? {
            role: "button",
            tabIndex: 0,
            onClick: open,
            onKeyDown: (event: KeyboardEvent) => {
              if (event.key !== "Enter" && event.key !== " ") return
              event.preventDefault()
              open()
            },
          }
        : { role: "group" })}
    >
      {children(page, stage)}
      <span aria-hidden="true" data-quote-ignore="" data-find-skip="" className="viewer-page-number">
        {page + 1}
      </span>
    </div>
  )
})
