"use client"

/**
 * The marks for jumping between the messages a learner sent in a long chat: a
 * column of ticks where there is room beside the messages. Where there isn't, the
 * chat's menu opens `sent-messages-dialog`. `use-message-markers` knows where the
 * messages are.
 */

import {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
} from "react"

import type { MessageMarkers } from "@/components/chat/use-message-markers"
import { QuotedPassage } from "@/components/ui/markdown"
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover"
import { markersByDay, tickAt, tickLook, type MessageMarker } from "@/lib/client/message-markers"

/** Height of each tick with the space around it, in pixels, however many there are. */
const TICK_HEIGHT = 14

/** How far from an end the ticks start to fade there, in pixels scrolled, when there are more past it. */
const FADE_OVER = 60

/** How long the pointer can be off the ticks and their list before it closes, in milliseconds. */
const LEAVE_DELAY = 160

/** Moves between a list's buttons with the arrow, Home and End keys. */
export function moveFocus(event: KeyboardEvent<HTMLElement>): void {
  const buttons = [...event.currentTarget.querySelectorAll("button")]
  const at = buttons.findIndex((button) => button === document.activeElement)
  const next = {
    ArrowDown: Math.min(at + 1, buttons.length - 1),
    ArrowUp: Math.max(at - 1, 0),
    Home: 0,
    End: buttons.length - 1,
  }[event.key]
  if (next === undefined) return
  event.preventDefault()
  buttons[next]?.focus()
}

/** One message in the list. Memoised, since the row pointed at changes with every tick passed. */
const SentMessageRow = memo(function SentMessageRow({
  id,
  label,
  reading,
  pointed,
}: {
  id: string
  label: string
  reading: boolean
  pointed: boolean
}) {
  return (
    <li>
      <button
        type="button"
        data-marker={id}
        aria-current={reading || undefined}
        data-pointed={pointed || undefined}
        // Clear of the day above it when the keyboard moves up to it.
        className="block min-h-9 w-full cursor-pointer scroll-mt-8 rounded-lg px-2.5 py-1.5 text-left text-[15px] text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-pointed:bg-muted data-pointed:text-foreground aria-[current]:font-semibold aria-[current]:text-foreground"
      >
        <span className="block truncate">
          <QuotedPassage text={label} />
        </span>
      </button>
    </li>
  )
})

/**
 * Lists the learner's messages by day. The message whose tick is under the
 * pointer stays in the middle; without one, it opens at the one being read.
 *
 * @param props.pointedId - The message whose tick is under the pointer.
 */
function SentMessageList({
  markers,
  readingId,
  pointedId,
  onPick,
}: {
  markers: readonly MessageMarker[]
  readingId: string | undefined
  pointedId?: string
  onPick: (id: string) => void
}) {
  const id = useId()
  const listRef = useRef<HTMLDivElement>(null)
  /** Whether it has been scrolled to where it opens. */
  const placedRef = useRef(false)
  const [now] = useState(() => Date.now())
  const days = useMemo(() => markersByDay(markers, now), [markers, now])

  // As it opens and as the pointer moves along the ticks; between those the learner is scrolling it.
  useLayoutEffect(() => {
    const list = listRef.current
    const row =
      list?.querySelector<HTMLElement>("[data-pointed]") ??
      // Leaving the ticks for the list must not move it.
      (placedRef.current ? null : list?.querySelector<HTMLElement>("[aria-current]"))
    placedRef.current = true
    if (list && row) list.scrollTop = row.offsetTop - (list.clientHeight - row.offsetHeight) / 2
  }, [pointedId])

  return (
    <div
      ref={listRef}
      onKeyDown={moveFocus}
      // The composer keeps the keyboard when a message is picked with a pointer.
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => {
        const row = (event.target as Element).closest<HTMLElement>("[data-marker]")
        if (row) onPick(row.dataset.marker!)
      }}
      className="relative max-h-[min(29rem,60vh)] overflow-y-auto overscroll-contain rounded-[inherit] px-1 pb-1"
    >
      {days.map(({ label, markers: sent }, index) => (
        <section key={sent[0]!.id} aria-labelledby={`${id}-${index}`}>
          <h3
            id={`${id}-${index}`}
            className="sticky top-0 z-10 bg-popover px-2.5 pt-2.5 pb-1 text-[13px] font-medium text-muted-foreground"
          >
            {label}
          </h3>
          <ul>
            {sent.map((marker) => (
              <SentMessageRow
                key={marker.id}
                id={marker.id}
                label={marker.label}
                reading={marker.id === readingId}
                pointed={marker.id === pointedId}
              />
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}

/**
 * Draws a tick for each message the learner sent, down the chat's right edge,
 * with a longer one for the message being read. Pointing at them lists the
 * messages; pressing one jumps to it. They are one stop for the keyboard, which
 * opens the list, as a tap does.
 *
 * Ticks keep their size however many there are. When they don't all fit, they
 * scroll by themselves, leaving the chat where it is, and go back to the message
 * being read once the pointer has gone.
 *
 * Memoised, and keeps the message being read to itself, so scrolling draws
 * nothing else.
 */
export const MessageTicks = memo(function MessageTicks({
  markers,
  scrollerRef,
  reading,
  onJump,
}: {
  markers: readonly MessageMarker[]
  scrollerRef: RefObject<HTMLDivElement | null>
  reading: MessageMarkers["reading"]
  onJump: MessageMarkers["jump"]
}) {
  const [readingId, setReadingId] = useState<string>()
  /** The tick under the pointer. */
  const [pointed, setPointed] = useState<number>()
  /** What opened the list: a pointer resting on the ticks, or a press, which moves the keyboard into it. */
  const [opened, setOpened] = useState<"hover" | "press">()
  /** How far down the ticks the list opened, in pixels; their middle when no pointer opened it. */
  const [openedAt, setOpenedAt] = useState<number>()
  const areaRef = useRef<HTMLDivElement>(null)
  /** What the ticks scroll in, and the button that holds them all. */
  const railRef = useRef<HTMLDivElement>(null)
  const ticksRef = useRef<HTMLButtonElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  /** The pointer's height on screen while it is on the ticks, to know which one scrolls under it. */
  const pointerRef = useRef<number>(undefined)
  const touchedRef = useRef(false)
  /** Whether closing the list should give the keyboard back to the ticks. */
  const returnFocusRef = useRef(false)
  const leavingRef = useRef<number>(undefined)

  const readingIndex = markers.findIndex(({ id }) => id === readingId)
  /** Whether the ticks are left alone, so they follow the message being read. */
  const resting = pointed === undefined && opened === undefined
  const wasRestingRef = useRef(true)

  useEffect(() => {
    const scroller = scrollerRef.current
    if (!scroller) return
    const update = (): void => setReadingId(reading())
    // Also reports the size it starts with, which marks the first message.
    const observer = new ResizeObserver(update)
    observer.observe(scroller)
    if (scroller.firstElementChild) observer.observe(scroller.firstElementChild)
    scroller.addEventListener("scroll", update, { passive: true })
    return () => {
      observer.disconnect()
      scroller.removeEventListener("scroll", update)
    }
  }, [scrollerRef, reading])

  useEffect(() => () => window.clearTimeout(leavingRef.current), [])

  /** Fades the ticks at an end that has more of them past it. */
  const fade = useCallback((): void => {
    const rail = railRef.current
    if (!rail) return
    const past = rail.scrollHeight - rail.clientHeight
    const above = Math.min(1, rail.scrollTop / FADE_OVER)
    const below = Math.min(1, Math.max(0, past - rail.scrollTop) / FADE_OVER)
    rail.style.maskImage =
      past > 0
        ? `linear-gradient(rgb(0 0 0 / ${1 - above}), #000 ${above * 15}%, #000 ${100 - below * 15}%, rgb(0 0 0 / ${1 - below}))`
        : ""
  }, [])

  // Keeps the tick of the message being read in the middle, gliding back to it after the pointer has been there.
  useLayoutEffect(() => {
    const rail = railRef.current
    const glide = !wasRestingRef.current
    wasRestingRef.current = resting
    if (!rail || !resting || readingIndex < 0) return
    /** Scrolls the ticks so the one being read is in the middle. */
    const centre = (behavior: ScrollBehavior): void =>
      rail.scrollTo({ top: (readingIndex + 0.5) * TICK_HEIGHT - rail.clientHeight / 2, behavior })
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    centre(glide && !still ? "smooth" : "auto")
    fade()
    let height = rail.clientHeight
    const observer = new ResizeObserver(() => {
      if (rail.clientHeight === height) return
      height = rail.clientHeight
      centre("auto")
      fade()
    })
    observer.observe(rail)
    return () => observer.disconnect()
  }, [resting, readingIndex, markers.length, fade])

  /** Keeps the list open while the pointer is on it or the ticks. */
  const stay = (): void => window.clearTimeout(leavingRef.current)
  /** Closes a list the pointer opened, unless it comes back. */
  const leave = (): void => {
    stay()
    leavingRef.current = window.setTimeout(
      () => setOpened((by) => (by === "hover" ? undefined : by)),
      LEAVE_DELAY
    )
  }

  /** Finds the tick at a pointer's height. */
  const tickUnder = (clientY: number): number => {
    const { top, height } = ticksRef.current!.getBoundingClientRect()
    return tickAt(clientY - top, height, markers.length)
  }

  /** Opens the list as a tick reaches the pointer. After a jump it stays closed until the next one. */
  const point = (clientY: number): void => {
    const tick = tickUnder(clientY)
    if (tick === pointed) return
    setPointed(tick)
    if (opened) return
    setOpenedAt(clientY - areaRef.current!.getBoundingClientRect().top)
    setOpened("hover")
  }

  /** Follows a pointer along the ticks. A finger scrolls them instead. */
  const follow = (event: PointerEvent): void => {
    if (event.pointerType === "touch") return
    stay()
    pointerRef.current = event.clientY
    point(event.clientY)
  }

  /** Moves the keyboard into the list, to the message being read. */
  const focusList = (): void =>
    contentRef.current?.querySelector<HTMLElement>("[aria-current]")?.focus()

  /** Opens the list for a key or a tap, or puts it away again. */
  const press = (): void => {
    returnFocusRef.current = true
    if (!opened) setOpenedAt(undefined)
    setOpened(opened === "press" ? undefined : "press")
    // The pointer already had it open, so it won't take the keyboard by opening.
    if (opened === "hover") focusList()
  }

  /** Jumps to a message and puts the list away. */
  const pick = (id: string, focus: boolean): void => {
    returnFocusRef.current = false
    setOpened(undefined)
    onJump(id, focus)
    setReadingId(id)
  }

  return (
    <Popover
      open={opened !== undefined}
      onOpenChange={(open) => {
        if (!open) setOpened(undefined)
      }}
    >
      {/* Between the header, with its second row, and the composer. */}
      <div
        ref={areaRef}
        className="pointer-events-none absolute top-28 right-4 bottom-44 z-30 flex items-center"
      >
        {/* The list opens beside the pointer, and stays there while the ticks move. */}
        <PopoverAnchor
          aria-hidden="true"
          className="absolute inset-x-0"
          style={{ top: openedAt ?? "50%" }}
        />
        {/* Holds the ring for the keyboard, which the fade on the ticks would cut off. */}
        <div className="flex max-h-full rounded-md has-focus-visible:ring-2 has-focus-visible:ring-ring">
          <div
            ref={railRef}
            className="pointer-events-auto overflow-x-hidden overflow-y-auto overscroll-contain [scrollbar-width:none]"
            onPointerEnter={follow}
            onPointerMove={follow}
            onPointerLeave={() => {
              pointerRef.current = undefined
              setPointed(undefined)
              leave()
            }}
            onScroll={() => {
              fade()
              if (pointerRef.current !== undefined) point(pointerRef.current)
            }}
            onWheel={(event) => {
              const { scrollHeight, clientHeight } = event.currentTarget
              // With every tick in view there is nothing here to scroll. They are beside the messages,
              // not among them, so the wheel wouldn't reach those.
              if (scrollHeight <= clientHeight) scrollerRef.current?.scrollBy({ top: event.deltaY })
            }}
          >
            <button
              ref={ticksRef}
              type="button"
              aria-label="Your messages"
              aria-haspopup="dialog"
              aria-expanded={opened !== undefined}
              style={{ height: markers.length * TICK_HEIGHT }}
              className="group/ticks flex cursor-pointer flex-col pr-0.5 pl-5 outline-none"
              onPointerDown={(event) => {
                touchedRef.current = event.pointerType === "touch"
              }}
              onMouseDown={(event) => event.preventDefault()}
              onClick={(event) => {
                // A key press has no pointer to say which tick, and a thumb covers several.
                if (event.detail === 0 || touchedRef.current) press()
                else pick(markers[tickUnder(event.clientY)]!.id, false)
              }}
            >
              {markers.map(({ id }, index) => (
                <span
                  key={id}
                  aria-hidden="true"
                  className="flex h-3.5 w-6 shrink-0 items-center justify-end"
                >
                  <span
                    style={tickLook(index, { reading: readingIndex, pointed })}
                    className="h-0.5 rounded-full bg-foreground transition-[width,opacity] duration-150"
                  />
                </span>
              ))}
            </button>
          </div>
        </div>
      </div>
      <PopoverContent
        ref={contentRef}
        side="left"
        collisionPadding={12}
        aria-label="Your messages"
        className="w-80 p-0"
        onPointerEnter={stay}
        onPointerLeave={leave}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          // Pointing at the ticks leaves the keyboard where it was, such as in the composer.
          if (opened === "press") focusList()
        }}
        onInteractOutside={(event) => {
          // The ticks decide for themselves. Anywhere else, such as the composer, keeps the keyboard.
          if (railRef.current?.contains(event.target as Node)) event.preventDefault()
          else returnFocusRef.current = false
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          if (returnFocusRef.current) ticksRef.current?.focus({ preventScroll: true })
          returnFocusRef.current = false
        }}
      >
        <SentMessageList
          markers={markers}
          readingId={readingId}
          pointedId={pointed === undefined ? undefined : markers[pointed]?.id}
          onPick={(id) => pick(id, opened === "press")}
        />
      </PopoverContent>
    </Popover>
  )
})
