"use client"

/**
 * The part of a page that moves as the learner goes to another one. The old
 * page's leaves quickly and the new one's follows it in, from the right going
 * further in and from the left coming back. Headers stay outside it: they hold
 * still, their tabs slide by themselves, and they can be pressed throughout.
 * One that comes after a page without a header fades in.
 *
 * The new page slides itself in, so it can be pressed from the start. The old
 * one has already gone by then, so its picture is moved by the browser's view
 * transitions, which React starts for every navigation (`.page` in
 * `app/globals.css`). A browser without them only leaves that part out.
 */

import { usePathname } from "next/navigation"
import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  ViewTransition,
  type ComponentProps,
  type ReactNode,
  type Ref,
  type RefObject,
} from "react"

import { usePanelShown, usePanelStep } from "@/components/motion/panel-shown"
import { assignRef } from "@/lib/assign-ref"
import { play } from "@/lib/client/motion"
import { pageDirection } from "@/lib/page-direction"

/** How far a page slides in, in pixels. */
const SLIDE = 26

/** How long a page takes to slide in, in milliseconds. */
const SLIDE_MS = 320

/** The head start the old page has to leave, in milliseconds. */
const LEAVE_MS = 40

/** The page before this one, to tell which way a change goes. */
let last: { pathname: string; step: number } | undefined

/** 1 when the latest change went further in, -1 when it came back. */
let way = 1

/** When the latest page change was drawn. */
let changedAt = -Infinity

/** When a page's header last went, to tell whether the next one takes its place. */
let headerLeftAt = -Infinity

/** Whether this is already inside a moving part, which takes it along. */
const InsidePage = createContext(false)

/**
 * Fades a page's header in when the page before it had none, as the Library
 * doesn't. One that takes another's place is there at once, so it seems to hold still.
 * @returns The ref of the part that fades.
 */
export function useHeaderArrival<Element extends HTMLElement>(): RefObject<Element | null> {
  const ref = useRef<Element>(null)
  const inside = useContext(InsidePage)
  useLayoutEffect(() => {
    // The first page of a visit is already on the screen, and headers that go
    // leave just before the ones that follow them arrive. A unit's parts each
    // have their own, and keep it while another part is showing.
    const follows =
      !last ||
      performance.now() - headerLeftAt < LEAVE_MS ||
      document.querySelectorAll("[data-page-header]").length > 1
    if (ref.current && !inside && !follows)
      play(ref.current, [{ opacity: 0 }, { opacity: 1 }], { duration: SLIDE_MS, delay: LEAVE_MS })
    return () => {
      headerLeftAt = performance.now()
    }
  }, [inside])
  return ref
}

/** Notes the page now showing, and which way the change to it went. */
function noteChange(pathname: string, step: number): void {
  if (last && last.pathname !== pathname) way = pageDirection(last.pathname, pathname) === "back" ? -1 : 1
  else if (last && last.step !== step) way = step < last.step ? -1 : 1
  if (last && (last.pathname !== pathname || last.step !== step)) changedAt = performance.now()
  last = { pathname, step }
  document.documentElement.style.setProperty("--page-way", String(way))
}

/**
 * Tells the stylesheet how much of a page that is leaving is behind the header
 * and the phone's bar of buttons, which stay above it.
 */
function describeLeaving(element: HTMLElement): void {
  const { top, bottom } = (element.closest("[data-page]") ?? element).getBoundingClientRect()
  let start = 0
  for (const header of document.querySelectorAll("[data-page-header]"))
    start = Math.max(start, header.getBoundingClientRect().bottom)
  const bar = document.querySelector("[data-app-bar]")?.getBoundingClientRect()
  const end = bar?.height ? bar.top : window.innerHeight
  const root = document.documentElement.style
  root.setProperty("--page-start", `${Math.max(0, Math.round(start - top))}px`)
  root.setProperty("--page-end", `${Math.max(0, Math.round(bottom - end))}px`)
}

/**
 * Renders the moving part as a plain `div`, taking the same props as one. One
 * inside another adds nothing, so shared page parts can each bring their own.
 * @param step The page's place among tabs that share one address.
 */
export function PageTransition({
  ref,
  step,
  ...props
}: ComponentProps<"div"> & { ref?: Ref<HTMLDivElement>; step?: number }) {
  const inside = useContext(InsidePage)
  const panelStep = usePanelStep()
  return inside ? <div ref={ref} {...props} /> : <MovingPage ref={ref} step={step ?? panelStep} {...props} />
}

/** Renders the one part that moves. */
function MovingPage({
  ref,
  step,
  children,
  ...props
}: ComponentProps<"div"> & { ref?: Ref<HTMLDivElement>; step: number; children?: ReactNode }) {
  const ownRef = useRef<HTMLDivElement>(null)
  const shown = usePanelShown()
  const pathname = usePathname()

  useLayoutEffect(() => {
    const element = ownRef.current
    if (!element || !shown) return
    noteChange(pathname, step)
    // Content that takes over from its placeholder part way carries on from there.
    const elapsed = performance.now() - changedAt
    const slide =
      elapsed < SLIDE_MS
        ? play(element, [{ opacity: 0, transform: `translateX(${way * SLIDE}px)` }, { opacity: 1, transform: "none" }], {
            duration: SLIDE_MS,
            delay: LEAVE_MS - elapsed,
          })
        : undefined
    return () => {
      slide?.cancel()
      describeLeaving(element)
    }
  }, [shown, pathname, step])

  return (
    <InsidePage value={true}>
      <PageLeaving>
        <div
          ref={(element) => {
            ownRef.current = element
            return assignRef(ref, element)
          }}
          {...props}
        >
          {children}
        </div>
      </PageLeaving>
    </InsidePage>
  )
}

/**
 * Lets a page be seen to leave. React only does this for what isn't inside an
 * element of a page that goes with it, so a page whose moving part is further
 * in puts this around its outermost element too, marked `data-page`. The
 * header in the picture is clipped away, as the next page's is already there.
 */
export function PageLeaving({ children }: { children: ReactNode }) {
  return (
    <ViewTransition exit="page" default="none">
      {children}
    </ViewTransition>
  )
}
