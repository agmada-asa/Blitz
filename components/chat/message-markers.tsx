"use client"

/**
 * The marks for jumping between the messages a learner sent in a long chat: a
 * column of ticks where there is room beside the messages, and a sheet opened
 * from the chat's menu where there isn't. `use-message-markers` knows where the
 * messages are.
 */

import {
  memo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
} from "react"

import type { MessageMarkers } from "@/components/chat/use-message-markers"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { QuotedPassage } from "@/components/ui/markdown"
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover"
import { tickAt, type MessageMarker } from "@/lib/client/message-markers"
import { cn } from "@/lib/utils"

/** Height each tick has while they all fit, in pixels. */
const TICK_HEIGHT = 14

/** How long the pointer can be off the ticks and their list before it closes, in milliseconds. */
const LEAVE_DELAY = 160

/** Moves between a list's buttons with the arrow, Home and End keys. */
function moveFocus(event: KeyboardEvent<HTMLElement>): void {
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

/**
 * Lists the learner's messages, opening with the one being read in the middle.
 *
 * @param props.pointedId - The message whose tick is under the pointer.
 * @param props.touch - Whether rows are sized for a thumb, on two lines, rather than a pointer.
 */
function SentMessageList({
  markers,
  readingId,
  pointedId,
  touch = false,
  onPick,
}: {
  markers: readonly MessageMarker[]
  readingId: string | undefined
  pointedId?: string
  touch?: boolean
  onPick: (id: string) => void
}) {
  const listRef = useRef<HTMLUListElement>(null)

  // Only as it opens; after that the learner is scrolling it.
  useLayoutEffect(() => {
    const list = listRef.current
    const row = list?.querySelector<HTMLElement>("[aria-current]")
    if (list && row)
      list.scrollTop = row.offsetTop - (list.clientHeight - row.offsetHeight) / 2
  }, [])

  useEffect(() => {
    if (pointedId)
      listRef.current?.querySelector("[data-pointed]")?.scrollIntoView({ block: "nearest" })
  }, [pointedId])

  return (
    <ul
      ref={listRef}
      onKeyDown={moveFocus}
      className={cn(
        "relative min-h-0 overflow-y-auto overscroll-contain",
        touch ? "-mx-3 flex-1 pb-3" : "max-h-[min(29rem,60vh)] p-1"
      )}
    >
      {markers.map(({ id, label }) => (
        <li key={id}>
          <button
            type="button"
            aria-current={id === readingId || undefined}
            data-pointed={id === pointedId || undefined}
            // The composer keeps the keyboard when a message is picked with a pointer.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onPick(id)}
            className={cn(
              "block w-full cursor-pointer text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-[current]:font-semibold aria-[current]:text-foreground",
              touch
                ? "min-h-12 rounded-xl px-3 py-2.5 text-base active:bg-muted/60 aria-[current]:bg-muted"
                : "min-h-9 rounded-lg px-2.5 py-1.5 text-[15px] text-muted-foreground hover:bg-muted hover:text-foreground data-pointed:bg-muted data-pointed:text-foreground"
            )}
          >
            <span className={touch ? "line-clamp-2" : "block truncate"}>
              <QuotedPassage text={label} />
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}

/**
 * Draws a tick for each message the learner sent, down the chat's right edge,
 * with a longer one for the message being read. Pointing at them lists the
 * messages; pressing one jumps to it. They are one stop for the keyboard, which
 * opens the list, as a tap does.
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
  const railRef = useRef<HTMLButtonElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const touchedRef = useRef(false)
  /** Whether closing the list should give the keyboard back to the ticks. */
  const returnFocusRef = useRef(false)
  const leavingRef = useRef<number>(undefined)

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
    const { top, height } = railRef.current!.getBoundingClientRect()
    return tickAt(clientY - top, height, markers.length)
  }

  /** Opens the list as the pointer reaches a tick. After a jump it stays closed until the next one. */
  const point = (event: PointerEvent): void => {
    if (event.pointerType === "touch") return
    stay()
    const tick = tickUnder(event.clientY)
    if (tick === pointed) return
    setPointed(tick)
    setOpened((by) => by ?? "hover")
  }

  /** Moves the keyboard into the list, to the message being read. */
  const focusList = (): void =>
    contentRef.current?.querySelector<HTMLElement>("[aria-current]")?.focus()

  /** Opens the list for a key or a tap, or puts it away again. */
  const press = (): void => {
    returnFocusRef.current = true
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
      <div className="pointer-events-none absolute top-28 right-4 bottom-44 z-30 flex items-center">
        <PopoverAnchor asChild>
          <button
            ref={railRef}
            type="button"
            aria-label="Your messages"
            aria-haspopup="dialog"
            aria-expanded={opened !== undefined}
            style={{ height: markers.length * TICK_HEIGHT }}
            className="group/ticks pointer-events-auto flex max-h-full cursor-pointer flex-col rounded-md pr-0.5 pl-5 outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onPointerEnter={point}
            onPointerMove={point}
            onPointerLeave={() => {
              setPointed(undefined)
              leave()
            }}
            onPointerDown={(event) => {
              touchedRef.current = event.pointerType === "touch"
            }}
            onMouseDown={(event) => event.preventDefault()}
            onClick={(event) => {
              // A key press has no pointer to say which tick, and a thumb covers several.
              if (event.detail === 0 || touchedRef.current) press()
              else pick(markers[tickUnder(event.clientY)]!.id, false)
            }}
            // The ticks are beside the messages, not among them, so the wheel wouldn't reach those.
            onWheel={(event) => scrollerRef.current?.scrollBy({ top: event.deltaY })}
          >
            {markers.map(({ id }, index) => (
              <span
                key={id}
                aria-hidden="true"
                className="flex min-h-0 w-6 flex-1 items-center justify-end"
              >
                <span
                  className={cn(
                    "h-0.5 max-h-full rounded-full bg-foreground transition-[width,opacity] duration-150",
                    id === readingId
                      ? "w-6"
                      : index === pointed
                        ? "w-5 opacity-90"
                        : "w-3.5 opacity-30 group-hover/ticks:opacity-45"
                  )}
                />
              </span>
            ))}
          </button>
        </PopoverAnchor>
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
          if (returnFocusRef.current) railRef.current?.focus()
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

/**
 * Lists the learner's messages in a dialog, for a chat with no room for ticks.
 *
 * @param props.readingId - The message being read as it opened.
 * @param props.container - The side pane to open inside, for a chat in one.
 */
export function SentMessagesDialog({
  open,
  onOpenChange,
  markers,
  readingId,
  container,
  onJump,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  markers: readonly MessageMarker[]
  readingId: string | undefined
  container: HTMLElement | null
  onJump: MessageMarkers["jump"]
}) {
  /** The message picked, which is jumped to once the dialog has let go of the page. */
  const pickedRef = useRef<string>(undefined)
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        aria-describedby={undefined}
        container={container}
        className={cn(
          "flex max-h-[85dvh] flex-col gap-3 overflow-hidden pb-0 max-sm:pb-[env(safe-area-inset-bottom)] sm:pb-0",
          container && "max-h-[calc(100%-2rem)] sm:w-[calc(100%-2rem)] sm:max-w-sm"
        )}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          const dialog = event.currentTarget as HTMLElement
          dialog.querySelector<HTMLElement>("[aria-current]")?.focus({ preventScroll: true })
        }}
        onCloseAutoFocus={(event) => {
          const picked = pickedRef.current
          pickedRef.current = undefined
          if (!picked) return
          event.preventDefault()
          onJump(picked, true)
        }}
      >
        <DialogHeader className="shrink-0">
          <DialogTitle>Your messages</DialogTitle>
        </DialogHeader>
        <SentMessageList
          touch
          markers={markers}
          readingId={readingId}
          onPick={(id) => {
            pickedRef.current = id
            onOpenChange(false)
          }}
        />
      </DialogContent>
    </Dialog>
  )
}
