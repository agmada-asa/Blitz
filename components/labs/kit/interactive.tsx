/** The lab kit's things to drag, sort, mark up and select. Props are described in `lib/labs/api.d.ts`. */
import {
  createContext,
  Fragment,
  useContext,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react"

import { ArrowDownIcon, ArrowUpIcon, DragHandleIcon } from "@/components/ui/icon"
import { cn } from "@/lib/utils"

import { colour, TONE_SURFACE, type PropsOf } from "./layout"
import { Mark } from "./study"
import { clamp } from "./tools"

/** Border classes for an item marked right or wrong. */
const MARKED = { right: TONE_SURFACE.good, wrong: TONE_SURFACE.bad }

/** Turns a pointer's screen position into the Stage's own units. */
const StagePoint = createContext<(event: { clientX: number; clientY: number }) => { x: number; y: number }>(() => ({
  x: 0,
  y: 0,
}))

/** An SVG that scales to fit, with pointer positions in its own units. */
export function Stage({ width, height, label, onPoint, children }: PropsOf<"Stage">) {
  const svg = useRef<SVGSVGElement>(null)
  const toPoint = useMemo(
    () => (event: { clientX: number; clientY: number }) => {
      const matrix = svg.current?.getScreenCTM()?.inverse()
      if (!matrix) return { x: 0, y: 0 }
      const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix)
      return { x, y }
    },
    []
  )
  /** Passes a pointer event on, keeping hold of a drag that leaves the drawing. */
  const pass = (kind: "down" | "move" | "up") => (event: PointerEvent<SVGSVGElement>) => {
    if (!onPoint) return
    if (kind === "down") event.currentTarget.setPointerCapture(event.pointerId)
    onPoint(toPoint(event), kind)
  }
  return (
    // The drawing never grows past its natural size by much, so text stays in proportion on a wide screen.
    <div className="mx-auto w-full min-w-0" style={{ maxWidth: Math.max(width * 1.25, 480) }}>
      <svg
        ref={svg}
        viewBox={`0 0 ${width} ${height}`}
        role="group"
        aria-label={label}
        // Text a little past the edge still shows; anything further out stays hidden.
        className={cn(
          "lab-stage block h-auto w-full overflow-visible font-sans select-none [clip-path:inset(-8px_-14px)] [&_text]:font-sans",
          onPoint && "touch-none"
        )}
        fill={colour("text")}
        fontSize={14}
        onPointerDown={pass("down")}
        onPointerMove={pass("move")}
        onPointerUp={pass("up")}
        onPointerCancel={pass("up")}
      >
        <StagePoint.Provider value={toPoint}>{children}</StagePoint.Provider>
      </svg>
    </div>
  )
}

/** Something to drag in a Stage, or move with the arrow keys. */
export function Handle({ x, y, onMove, label, colour: paint = "brand", bounds, children }: PropsOf<"Handle">) {
  const toPoint = useContext(StagePoint)
  const grab = useRef<{ dx: number; dy: number } | null>(null)

  /** Moves to a point, kept inside the bounds. */
  function move(nextX: number, nextY: number) {
    if (!bounds) return onMove(nextX, nextY)
    onMove(clamp(nextX, bounds.minX, bounds.maxX), clamp(nextY, bounds.minY, bounds.maxY))
  }

  /** Moves by a small step, or a larger one with Shift. */
  function nudge(event: KeyboardEvent) {
    const step = event.shiftKey ? 20 : 5
    const by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key]
    if (!by) return
    event.preventDefault()
    move(x + by[0], y + by[1])
  }

  return (
    <g
      transform={`translate(${x} ${y})`}
      role="button"
      tabIndex={0}
      aria-label={label}
      className="group cursor-grab touch-none outline-none active:cursor-grabbing"
      onKeyDown={nudge}
      onPointerDown={(event) => {
        event.stopPropagation()
        event.currentTarget.setPointerCapture(event.pointerId)
        const point = toPoint(event)
        grab.current = { dx: x - point.x, dy: y - point.y }
      }}
      onPointerMove={(event) => {
        if (!grab.current) return
        event.stopPropagation()
        const point = toPoint(event)
        move(point.x + grab.current.dx, point.y + grab.current.dy)
      }}
      onPointerUp={() => (grab.current = null)}
      onPointerCancel={() => (grab.current = null)}
    >
      {/* A wider unseen target, so a finger can catch it. */}
      <circle r={24} fill="transparent" />
      <circle r={20} fill="none" strokeWidth={2} className="stroke-transparent group-focus-visible:stroke-ring" />
      {children ?? <circle r={10} fill={colour(paint)} stroke={colour("background")} strokeWidth={3} />}
    </g>
  )
}

/** Finds which element under the pointer has a data attribute, ignoring what is being dragged. */
function underPointer(event: PointerEvent, attribute: string): string | undefined {
  for (const element of document.elementsFromPoint(event.clientX, event.clientY)) {
    const found = element.closest(`[${attribute}]`)
    if (found) return found.getAttribute(attribute) ?? undefined
  }
  return undefined
}

/** A list to put in order: drag a row by its grip, or use its arrows. */
export function SortList({ items, order, onChange, marks, locked }: PropsOf<"SortList">) {
  const [dragging, setDragging] = useState<string | null>(null)
  const list = useRef<HTMLOListElement>(null)
  // Items missing from a saved order still show, at the end.
  const ids = [
    ...order.filter((id) => items.some((item) => item.id === id)),
    ...items.map((item) => item.id).filter((id) => !order.includes(id)),
  ]

  /** Moves an item to a place in the list. */
  function place(id: string, index: number) {
    const rest = ids.filter((other) => other !== id)
    rest.splice(clamp(index, 0, rest.length), 0, id)
    if (rest.some((other, at) => other !== ids[at])) onChange(rest)
  }

  /** Moves the dragged row past any row whose middle the pointer has crossed. */
  function drag(event: PointerEvent) {
    if (!dragging || !list.current) return
    // The release can be missed, such as when another window takes over.
    if (!event.buttons) return setDragging(null)
    const rows = [...list.current.children]
      .filter((row) => (row as HTMLElement).dataset.sortId !== dragging)
      .map((row) => row.getBoundingClientRect())
    const above = rows.filter((row) => event.clientY > row.top + row.height / 2).length
    place(dragging, above)
  }

  return (
    // The list follows the pointer, not the row, because a row loses it when it moves to a new place.
    <ol
      ref={list}
      className="flex min-w-0 flex-col gap-2"
      onPointerMove={drag}
      onPointerUp={() => setDragging(null)}
      onPointerCancel={() => setDragging(null)}
    >
      {ids.map((id, index) => {
        const item = items.find((candidate) => candidate.id === id)!
        const mark = marks?.[id]
        return (
          <li
            key={id}
            data-sort-id={id}
            className={cn(
              "flex min-h-12 items-center gap-2 rounded-lg border border-border bg-card py-1.5 pr-1.5 pl-1",
              dragging === id && "border-brand shadow-md",
              mark && MARKED[mark]
            )}
          >
            {locked ? (
              <span className="w-2" />
            ) : (
              <span
                aria-hidden="true"
                className="flex h-10 w-8 shrink-0 cursor-grab touch-none items-center justify-center text-muted-foreground active:cursor-grabbing"
                onPointerDown={(event) => {
                  list.current?.setPointerCapture(event.pointerId)
                  setDragging(id)
                }}
              >
                <DragHandleIcon className="size-4" />
              </span>
            )}
            <span className="w-5 shrink-0 text-sm text-muted-foreground tabular-nums">{index + 1}</span>
            <div className="min-w-0 flex-1 text-[0.95rem]">{item.label}</div>
            {mark ? <Mark right={mark === "right"} /> : null}
            {locked ? null : (
              <span className="flex shrink-0">
                {([-1, 1] as const).map((by) => {
                  const Icon = by < 0 ? ArrowUpIcon : ArrowDownIcon
                  return (
                    <button
                      key={by}
                      type="button"
                      aria-label={by < 0 ? `Move item ${index + 1} up` : `Move item ${index + 1} down`}
                      disabled={by < 0 ? index === 0 : index === ids.length - 1}
                      onClick={() => place(id, index + by)}
                      className="flex size-9 cursor-pointer items-center justify-center rounded-lg text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:opacity-30"
                    >
                      <Icon aria-hidden="true" className="size-4" />
                    </button>
                  )
                })}
              </span>
            )}
          </li>
        )
      })}
    </ol>
  )
}

/** Cards to sort into groups: drag one, or tap it and then tap where it goes. */
export function Buckets({ items, buckets, placed, onChange, marks, locked }: PropsOf<"Buckets">) {
  const [held, setHeld] = useState<string | null>(null)
  const [drag, setDrag] = useState<{ id: string; dx: number; dy: number; over?: string } | null>(null)
  const start = useRef<{ x: number; y: number } | null>(null)
  /** Whether the last press was a drag, whose click must not pick the card up again. */
  const dragged = useRef(false)
  const loose = items.filter((item) => !buckets.some((bucket) => bucket.id === placed[item.id]))

  /** Puts an item in a group, or back with the unsorted ones. */
  function put(id: string, bucket: string | undefined) {
    const next = { ...placed }
    if (bucket) next[id] = bucket
    else delete next[id]
    onChange(next)
    setHeld(null)
  }

  /** Renders one card. */
  const card = (item: (typeof items)[number]) => {
    const mark = marks?.[item.id]
    const moving = drag?.id === item.id
    return (
      <button
        key={item.id}
        type="button"
        disabled={locked}
        aria-pressed={held === item.id}
        onClick={(event) => {
          event.stopPropagation()
          // A key press is a click with no count, and never the end of a drag.
          if (!dragged.current || !event.detail) setHeld(held === item.id ? null : item.id)
        }}
        onPointerDown={(event) => {
          if (locked) return
          dragged.current = false
          start.current = { x: event.clientX, y: event.clientY }
          event.currentTarget.setPointerCapture(event.pointerId)
        }}
        onPointerMove={(event) => {
          if (!start.current) return
          const dx = event.clientX - start.current.x
          const dy = event.clientY - start.current.y
          // A small wobble is still a tap.
          if (!moving && Math.hypot(dx, dy) < 6) return
          dragged.current = true
          setDrag({ id: item.id, dx, dy, over: underPointer(event, "data-bucket") })
        }}
        onPointerUp={(event) => {
          start.current = null
          if (!moving) return
          const over = underPointer(event, "data-bucket")
          setDrag(null)
          if (over !== undefined) put(item.id, over || undefined)
        }}
        onPointerCancel={() => {
          start.current = null
          setDrag(null)
        }}
        className={cn(
          "flex min-h-10 max-w-full cursor-grab touch-none items-center gap-2 rounded-lg border border-border bg-background px-3 py-1.5 text-left text-[0.95rem] outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default",
          held === item.id && "border-brand ring-2 ring-brand/40",
          moving && "relative z-20 cursor-grabbing border-brand shadow-lg",
          mark && MARKED[mark]
        )}
        style={moving ? { transform: `translate(${drag.dx}px, ${drag.dy}px)`, pointerEvents: "none" } : undefined}
      >
        <span className="min-w-0">{item.label}</span>
        {mark ? <Mark right={mark === "right"} /> : null}
      </button>
    )
  }

  return (
    <div className="flex min-w-0 flex-col gap-3">
      {loose.length || !locked ? (
        <div
          data-bucket=""
          onClick={() => held && put(held, undefined)}
          className="flex min-h-14 flex-wrap content-start items-start gap-2 rounded-xl border border-dashed border-border p-2.5"
        >
          {loose.length ? loose.map(card) : <p className="p-1.5 text-sm text-muted-foreground">Everything is sorted.</p>}
          {/* A real button, so the keyboard can put a card back too. */}
          {held && !loose.some((item) => item.id === held) ? (
            <button
              type="button"
              className="min-h-10 cursor-pointer rounded-lg px-3 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Put it back here
            </button>
          ) : null}
        </div>
      ) : null}
      {held ? (
        <p role="status" className="text-sm text-muted-foreground">
          Now tap where it goes.
        </p>
      ) : null}
      <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] gap-3">
        {buckets.map((bucket) => (
          <div
            key={bucket.id}
            data-bucket={bucket.id}
            onClick={() => held && put(held, bucket.id)}
            className={cn(
              "flex min-h-28 min-w-0 flex-col gap-2 rounded-xl border border-border bg-muted/40 p-2.5 transition-colors",
              held && "cursor-pointer border-brand/60 hover:bg-brand/10",
              drag?.over === bucket.id && "border-brand bg-brand/12"
            )}
          >
            {/* A real button when a card is held, so the keyboard can place it too. */}
            {held ? (
              <button
                type="button"
                className="cursor-pointer rounded px-1 text-left text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {bucket.label}
              </button>
            ) : (
              <p className="px-1 text-sm font-medium">{bucket.label}</p>
            )}
            {bucket.note ? <p className="-mt-1.5 px-1 text-xs text-muted-foreground">{bucket.note}</p> : null}
            <div className="flex flex-wrap items-start gap-2">
              {items.filter((item) => placed[item.id] === bucket.id).map(card)}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

/** The words of a passage, as numbered by `Passage`. */
export function passageWords(text: string): string[] {
  return text.split(/\s+/).filter(Boolean)
}

/** A text whose words can be marked with labels. */
export function Passage({ text, labels, marks, onChange, locked }: PropsOf<"Passage">) {
  const [active, setActive] = useState(labels[0]?.id)
  const [span, setSpan] = useState<{ from: number; to: number } | null>(null)
  const lines = useMemo(() => {
    let next = 0
    return text
      .replace(/^\n+|\s+$/g, "")
      .split("\n")
      .map((line) => passageWords(line).map((word) => ({ word, index: next++ })))
  }, [text])
  const label = (id: string) => labels.find((candidate) => candidate.id === id)
  const markAt = (index: number) => marks.find((mark) => index >= mark.from && index <= mark.to)

  /** Marks a run of words, replacing marks it touches; marking the same words again clears them. */
  function apply(from: number, to: number) {
    if (!active) return
    const start = Math.min(from, to)
    const end = Math.max(from, to)
    const touching = marks.filter((mark) => mark.from <= end && mark.to >= start)
    const others = marks.filter((mark) => !touching.includes(mark))
    const clears = touching.length === 1 && touching[0].label === active && start >= touching[0].from && end <= touching[0].to
    onChange(
      clears ? others : [...others, { from: start, to: end, label: active }].sort((a, b) => a.from - b.from)
    )
  }

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div role="radiogroup" aria-label="Label to mark with" className="flex flex-wrap gap-2">
        {labels.map((one) => (
          <button
            key={one.id}
            type="button"
            role="radio"
            aria-checked={one.id === active}
            disabled={locked}
            onClick={() => setActive(one.id)}
            className={cn(
              "flex min-h-9 cursor-pointer items-center gap-2 rounded-full border border-border px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default",
              one.id === active && !locked && "border-foreground font-medium"
            )}
          >
            <span aria-hidden="true" className="size-3 rounded-full" style={{ background: colour(one.colour) }} />
            {one.label}
          </button>
        ))}
      </div>
      <div
        className={cn(
          "rounded-xl border border-border bg-card px-4 py-4 text-lg leading-[2.1] sm:px-6",
          !locked && "touch-pan-y select-none"
        )}
        onPointerMove={(event) => {
          if (!span || locked) return
          const over = underPointer(event, "data-word")
          if (over !== undefined) setSpan({ from: span.from, to: Number(over) })
        }}
        onPointerUp={() => {
          if (span) apply(span.from, span.to)
          setSpan(null)
        }}
        onPointerCancel={() => setSpan(null)}
        onPointerLeave={() => setSpan(null)}
      >
        {lines.map((words, line) => (
          <p key={line} className="min-h-[1em]">
            {words.map(({ word, index }) => {
              const mark = markAt(index)
              const paint = mark && label(mark.label)
              const picking = span && index >= Math.min(span.from, span.to) && index <= Math.max(span.from, span.to)
              // The space after a word belongs to the mark when the mark carries on.
              const joined = mark && mark.to > index && words.some((other) => other.index === index + 1)
              const background = picking
                ? "color-mix(in oklab, var(--foreground) 16%, transparent)"
                : paint
                  ? `color-mix(in oklab, ${colour(paint.colour)} 30%, transparent)`
                  : undefined
              return (
                <Fragment key={index}>
                  <span
                    data-word={index}
                    role={locked ? undefined : "button"}
                    tabIndex={locked ? undefined : 0}
                    aria-label={paint ? `${word}, marked ${paint.label}` : undefined}
                    onPointerDown={(event) => {
                      if (locked) return
                      // Touch captures the pointer to the first word, which would hide the words dragged over.
                      if (event.currentTarget.hasPointerCapture(event.pointerId))
                        event.currentTarget.releasePointerCapture(event.pointerId)
                      setSpan({ from: index, to: index })
                    }}
                    onKeyDown={(event) => {
                      if (locked || (event.key !== "Enter" && event.key !== " ")) return
                      event.preventDefault()
                      apply(index, index)
                    }}
                    className={cn(
                      "rounded-sm py-1 outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      !locked && "cursor-pointer hover:bg-muted"
                    )}
                    style={{
                      background,
                      boxShadow: paint ? `inset 0 -2px 0 ${colour(paint.colour)}` : undefined,
                    }}
                  >
                    {word}
                    {joined ? " " : null}
                  </span>
                  {joined ? null : " "}
                </Fragment>
              )
            })}
          </p>
        ))}
      </div>
    </div>
  )
}

/** Events in order along an axis, with the chosen one's detail underneath. */
export function Timeline({ events, format = String, selected, onSelect }: PropsOf<"Timeline">) {
  const [own, setOwn] = useState<string>()
  const chosen = selected ?? own
  const sorted = [...events].sort((a, b) => a.at - b.at)
  const from = sorted[0]?.at ?? 0
  const span = (sorted[sorted.length - 1]?.at ?? 1) - from || 1
  const open = sorted.find((event) => event.id === chosen)

  /** Opens an event. */
  function choose(id: string) {
    setOwn(id)
    onSelect?.(id)
  }

  return (
    <div className="flex min-w-0 flex-col gap-4">
      {/* The strip shows real spacing; the list under it has room for the names on any screen. */}
      <div aria-hidden="true" className="relative mx-2 h-6">
        <div className="absolute inset-x-0 top-1/2 h-0.5 -translate-y-1/2 rounded bg-border" />
        {sorted.map((event) => (
          <span
            key={event.id}
            onClick={() => choose(event.id)}
            className={cn(
              "absolute top-1/2 size-3.5 -translate-1/2 cursor-pointer rounded-full border-2 border-background",
              event.id === chosen && "size-5"
            )}
            style={{ left: `${((event.at - from) / span) * 100}%`, background: colour(event.tone ?? "brand") }}
          />
        ))}
      </div>
      <ol className="flex min-w-0 flex-col">
        {sorted.map((event) => (
          <li key={event.id} className="min-w-0">
            <button
              type="button"
              aria-expanded={event.id === chosen}
              onClick={() => choose(event.id)}
              className={cn(
                "flex min-h-10 w-full cursor-pointer items-baseline gap-3 rounded-lg px-2 py-1.5 text-left text-[0.95rem] outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring",
                event.id === chosen && "bg-muted font-medium"
              )}
            >
              <span className="w-16 shrink-0 text-sm text-muted-foreground tabular-nums">{format(event.at)}</span>
              <span className="min-w-0">{event.label}</span>
            </button>
            {event.id === open?.id && event.detail ? (
              <div className="max-w-prose py-2 pr-2 pl-[5.25rem] text-[0.95rem] leading-relaxed text-muted-foreground">
                {event.detail}
              </div>
            ) : null}
          </li>
        ))}
      </ol>
    </div>
  )
}

/** Narrowest a diagram is drawn, in pixels; it scrolls sideways below that. */
const DIAGRAM_MIN_WIDTH = 540

/** Boxes joined by arrows, placed by percentage. */
export function Diagram({ nodes, edges, label, height = 340, selected, onSelect }: PropsOf<"Diagram">) {
  const width = 720
  const boxes = new Map(
    nodes.map((node) => {
      // Sized from the text, since SVG can't be measured before it is drawn.
      const longest = Math.max(node.label.length * 7.9, (node.note?.length ?? 0) * 6.6)
      const box = { w: clamp(longest + 28, 64, 220), h: node.note ? 52 : 38 }
      return [
        node.id,
        {
          ...box,
          x: clamp((node.x / 100) * width, box.w / 2 + 2, width - box.w / 2 - 2),
          y: clamp((node.y / 100) * height, box.h / 2 + 2, height - box.h / 2 - 2),
        },
      ] as const
    })
  )

  /** Where a line from one box's centre towards another leaves the box. */
  function edgeOf(id: string, towards: { x: number; y: number }, gap: number) {
    const box = boxes.get(id)!
    const dx = towards.x - box.x
    const dy = towards.y - box.y
    const reach = Math.min(
      dx ? (box.w / 2 + gap) / Math.abs(dx) : Infinity,
      dy ? (box.h / 2 + gap) / Math.abs(dy) : Infinity
    )
    return { x: box.x + dx * Math.min(1, reach), y: box.y + dy * Math.min(1, reach) }
  }

  return (
    <div className="max-w-full overflow-x-auto">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="group"
        aria-label={label}
        className="block h-auto w-full font-sans"
        style={{ minWidth: DIAGRAM_MIN_WIDTH }}
        fontSize={14}
      >
        {edges.map((edge, index) => {
          const from = boxes.get(edge.from)
          const to = boxes.get(edge.to)
          if (!from || !to || edge.from === edge.to) return null
          // Two arrows between the same boxes run side by side.
          const twoWay = edges.some((other) => other.from === edge.to && other.to === edge.from)
          const length = Math.hypot(to.x - from.x, to.y - from.y) || 1
          const shift = twoWay ? 9 : 0
          const nx = (-(to.y - from.y) / length) * shift
          const ny = ((to.x - from.x) / length) * shift
          const a = edgeOf(edge.from, to, 2)
          const b = edgeOf(edge.to, from, 9)
          const paint = colour(edge.tone ?? "neutral")
          const angle = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI
          return (
            <g key={index}>
              <line
                x1={a.x + nx}
                y1={a.y + ny}
                x2={b.x + nx}
                y2={b.y + ny}
                stroke={paint}
                strokeWidth={edge.tone && edge.tone !== "neutral" ? 2.5 : 1.5}
                strokeDasharray={edge.dashed ? "5 4" : undefined}
              />
              <path d="M-7 -5L3 0L-7 5Z" fill={paint} transform={`translate(${b.x + nx} ${b.y + ny}) rotate(${angle})`} />
              {edge.label ? (
                <text
                  x={(a.x + b.x) / 2 + nx * 1.6}
                  y={(a.y + b.y) / 2 + ny * 1.6}
                  dy="0.32em"
                  textAnchor="middle"
                  fontSize={12.5}
                  fill={colour("muted")}
                  stroke={colour("background")}
                  strokeWidth={5}
                  paintOrder="stroke"
                >
                  {edge.label}
                </text>
              ) : null}
            </g>
          )
        })}
        {nodes.map((node) => {
          const box = boxes.get(node.id)!
          const tone = node.tone ?? "neutral"
          const paint = colour(tone === "neutral" ? "border" : tone)
          return (
            <g
              key={node.id}
              transform={`translate(${box.x} ${box.y})`}
              className={cn("group outline-none", onSelect && "cursor-pointer")}
              {...(onSelect
                ? {
                    role: "button",
                    tabIndex: 0,
                    "aria-pressed": node.id === selected,
                    onClick: () => onSelect(node.id),
                    onKeyDown: (event: KeyboardEvent) => {
                      if (event.key !== "Enter" && event.key !== " ") return
                      event.preventDefault()
                      onSelect(node.id)
                    },
                  }
                : {})}
            >
              <rect
                x={-box.w / 2}
                y={-box.h / 2}
                width={box.w}
                height={box.h}
                rx={9}
                fill={colour("surface")}
                stroke={node.id === selected ? colour("brand") : paint}
                strokeWidth={node.id === selected ? 2.5 : 1.5}
                className="group-focus-visible:stroke-ring"
              />
              {tone === "neutral" ? null : (
                <rect x={-box.w / 2} y={-box.h / 2} width={box.w} height={box.h} rx={9} fill={paint} opacity={0.14} />
              )}
              <text textAnchor="middle" y={node.note ? -7 : 0} dy="0.34em" fontWeight={500} fill={colour("text")}>
                {node.label}
              </text>
              {node.note ? (
                <text textAnchor="middle" y={13} dy="0.34em" fontSize={12} fill={colour("muted")}>
                  {node.note}
                </text>
              ) : null}
            </g>
          )
        })}
      </svg>
    </div>
  )
}
