/** The lab kit's tables, charts and code. Props are described in `lib/labs/api.d.ts`. */
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react"

import type * as Api from "@/lib/labs/api"
import { highlightCode } from "@/lib/code-highlight"
import { formatPlotNumber, niceTicks } from "@/lib/graph-plot"
import { cn } from "@/lib/utils"

import { Button } from "./controls"
import { colour, TONE_SURFACE, type PropsOf } from "./layout"
import { formatNumber } from "./tools"

/** Rows and columns; scrolls inside itself in both directions. */
export function Table({ columns, rows, highlight, onRowClick, maxHeight = 360 }: PropsOf<"Table">) {
  return (
    <div className="max-w-full overflow-auto rounded-lg border border-border" style={{ maxHeight }} tabIndex={0}>
      <table className="w-full border-collapse text-sm tabular-nums">
        <thead className="sticky top-0 z-10 bg-muted">
          <tr>
            {columns.map((column) => (
              <th
                key={column.key}
                scope="col"
                className={cn(
                  "px-3 py-2 font-medium whitespace-nowrap text-muted-foreground",
                  column.align === "right" ? "text-right" : "text-left"
                )}
              >
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => {
            const tone = highlight?.(index)
            return (
              <tr
                key={index}
                className={cn(
                  "border-t border-border",
                  tone && TONE_SURFACE[tone],
                  onRowClick && "cursor-pointer hover:bg-muted/60 focus-visible:bg-muted focus-visible:outline-none"
                )}
                {...(onRowClick
                  ? {
                      tabIndex: 0,
                      onClick: () => onRowClick(index),
                      onKeyDown: (event: KeyboardEvent) => {
                        if (event.key === "Enter") onRowClick(index)
                      },
                    }
                  : {})}
              >
                {columns.map((column) => (
                  <td key={column.key} className={cn("px-3 py-2 align-top", column.align === "right" && "text-right")}>
                    {row[column.key]}
                  </td>
                ))}
              </tr>
            )
          })}
        </tbody>
      </table>
      {rows.length ? null : <p className="px-3 py-4 text-sm text-muted-foreground">No rows</p>}
    </div>
  )
}

/** Follows an element's width, so a chart draws at its real size and its text never shrinks. */
function useWidth() {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const element = ref.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return { ref, width }
}

/** Returns the lowest and highest of some values, widened when there is no spread. */
function extent(values: number[], axis: { min?: number; max?: number } | undefined, fromZero: boolean) {
  const finite = values.filter(Number.isFinite)
  let min = axis?.min ?? Math.min(...(finite.length ? finite : [0]), ...(fromZero ? [0] : []))
  let max = axis?.max ?? Math.max(...(finite.length ? finite : [1]), ...(fromZero ? [0] : []))
  if (!(max > min)) {
    min -= 1
    max += 1
  }
  // Leave a little air above the highest point unless the axis is fixed.
  return { min, max: axis?.max === undefined ? max + (max - min) * 0.06 : max }
}

/** Space around a chart's plot area for its numbers and axis names. The last number on x is centred on the right edge. */
const PLOT = { top: 14, right: 24, bottom: 26, left: 46 }

/** Numbers on two axes as lines, areas, points or bars. */
export function Chart({ series, x, y, lines = [], height = 260 }: PropsOf<"Chart">) {
  const { ref, width } = useWidth()
  const clip = useId()
  const [pointer, setPointer] = useState<number | null>(null)
  const xs = series.flatMap((one) => one.points.map((point) => point[0]))
  const ys = series.flatMap((one) => one.points.map((point) => point[1]))
  const bars = series.some((one) => one.type === "bars")
  const barSeries = series.filter((one) => one.type === "bars")
  // Bars sit over their x, so the axis reaches half a bar's space past the first and last of them.
  const barXs = [...new Set(barSeries.flatMap((one) => one.points.map((point) => point[0])))]
    .filter(Number.isFinite)
    .sort((a, b) => a - b)
  const barStep = barXs.slice(1).reduce((least, value, index) => Math.min(least, value - barXs[index]), Infinity)
  const barSpace = Number.isFinite(barStep) ? barStep : 1
  const pointRange = extent(xs, x?.max === undefined && xs.length ? { min: x?.min, max: Math.max(...xs) } : x, false)
  const xRange = barXs.length
    ? {
        min: Math.min(pointRange.min, barXs[0] - barSpace / 2),
        max: Math.max(pointRange.max, barXs[barXs.length - 1] + barSpace / 2),
      }
    : pointRange
  const yRange = extent(ys, y, bars || series.some((one) => one.type === "area"))
  const top = PLOT.top + (y?.label ? 14 : 0)
  const bottom = height - PLOT.bottom - (x?.label ? 18 : 0)
  const right = Math.max(PLOT.left + 10, width - PLOT.right)
  const atX = (value: number) => PLOT.left + ((value - xRange.min) / (xRange.max - xRange.min)) * (right - PLOT.left)
  const atY = (value: number) => bottom - ((value - yRange.min) / (yRange.max - yRange.min)) * (bottom - top)
  const paint = (one: (typeof series)[number], index: number) => colour(one.colour ?? (((index % 6) + 1) as Api.Colour))
  const floor = atY(Math.max(yRange.min, Math.min(0, yRange.max)))

  // The readout shows each series' point nearest the pointer.
  const near =
    pointer === null
      ? []
      : series.flatMap((one, index) => {
          const point = one.points.reduce<[number, number] | undefined>(
            (best, candidate) =>
              !best || Math.abs(candidate[0] - pointer) < Math.abs(best[0] - pointer) ? candidate : best,
            undefined
          )
          return point ? [{ one, index, point }] : []
        })

  /** Moves the readout to the pointer. */
  function follow(event: PointerEvent<SVGSVGElement>) {
    const box = event.currentTarget.getBoundingClientRect()
    const share = (event.clientX - box.left - PLOT.left) / (right - PLOT.left)
    setPointer(xRange.min + Math.min(1, Math.max(0, share)) * (xRange.max - xRange.min))
  }

  return (
    <div ref={ref} className="min-w-0">
      {series.length > 1 ? (
        <ul className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
          {series.map((one, index) => (
            <li key={one.label} className="flex items-center gap-1.5">
              <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full" style={{ background: paint(one, index) }} />
              {one.label}
            </li>
          ))}
        </ul>
      ) : null}
      {width ? (
        <svg
          width={width}
          height={height}
          role="img"
          aria-label={`Chart of ${series.map((one) => one.label).join(", ")}`}
          onPointerMove={follow}
          onPointerDown={follow}
          onPointerLeave={() => setPointer(null)}
          className="block touch-pan-y text-xs"
        >
          <clipPath id={clip}>
            <rect x={PLOT.left} y={top - 4} width={right - PLOT.left} height={bottom - top + 8} />
          </clipPath>
          {niceTicks(yRange, Math.max(2, Math.round(height / 60))).map((tick) => (
            <g key={tick}>
              <line x1={PLOT.left} x2={right} y1={atY(tick)} y2={atY(tick)} stroke="var(--border)" />
              <text x={PLOT.left - 8} y={atY(tick)} dy="0.32em" textAnchor="end" fill="var(--muted-foreground)">
                {formatPlotNumber(tick)}
              </text>
            </g>
          ))}
          {niceTicks(xRange, Math.max(2, Math.round(width / 90))).map((tick) => (
            <text key={tick} x={atX(tick)} y={bottom + 17} textAnchor="middle" fill="var(--muted-foreground)">
              {formatPlotNumber(tick)}
            </text>
          ))}
          {y?.label ? (
            <text x={2} y={12} fill="var(--muted-foreground)">
              {y.label}
            </text>
          ) : null}
          {x?.label ? (
            <text x={(PLOT.left + right) / 2} y={height - 5} textAnchor="middle" fill="var(--muted-foreground)">
              {x.label}
            </text>
          ) : null}
          <g clipPath={`url(#${clip})`}>
            {series.map((one, index) => {
              const stroke = paint(one, index)
              const drawn = one.points.filter((point) => point.every(Number.isFinite))
              if (one.type === "points")
                return drawn.map((point, at) => (
                  <circle key={`${index}-${at}`} cx={atX(point[0])} cy={atY(point[1])} r={4} fill={stroke} />
                ))
              if (one.type === "bars") {
                // Several series of bars stand side by side over each x.
                const space = atX(xRange.min + barSpace) - atX(xRange.min)
                const thick = Math.min(42, Math.max(2, (space * 0.7) / barSeries.length))
                const shift = (barSeries.indexOf(one) - barSeries.length / 2) * thick
                return drawn.map((point, at) => (
                  <rect
                    key={`${index}-${at}`}
                    x={atX(point[0]) + shift}
                    y={Math.min(floor, atY(point[1]))}
                    width={thick}
                    height={Math.abs(floor - atY(point[1]))}
                    rx={Math.min(3, thick / 4)}
                    fill={stroke}
                  />
                ))
              }
              const path = drawn.map((point, at) => `${at ? "L" : "M"}${atX(point[0])} ${atY(point[1])}`).join("")
              return (
                <g key={index}>
                  {one.type === "area" && drawn.length ? (
                    <path
                      d={`${path}L${atX(drawn[drawn.length - 1][0])} ${floor}L${atX(drawn[0][0])} ${floor}Z`}
                      fill={stroke}
                      opacity={0.18}
                    />
                  ) : null}
                  <path
                    d={path}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={2.25}
                    strokeLinejoin="round"
                    strokeDasharray={one.dashed ? "6 5" : undefined}
                  />
                </g>
              )
            })}
            {lines.map((line, index) => {
              const upright = line.x !== undefined
              const at = upright ? atX(line.x!) : atY(line.y ?? 0)
              const paintLine = colour(line.colour ?? "neutral")
              // Upright labels sit on whichever side has room, and step down so neighbours don't overlap.
              const flip = at > (PLOT.left + right) / 2
              return (
                <g key={index}>
                  <line
                    {...(upright ? { x1: at, x2: at, y1: top, y2: bottom } : { x1: PLOT.left, x2: right, y1: at, y2: at })}
                    stroke={paintLine}
                    strokeWidth={1.5}
                    strokeDasharray="4 4"
                  />
                  <text
                    x={upright ? at + (flip ? -6 : 6) : right - 4}
                    y={upright ? top + 8 + (index % 3) * 15 : at - 6}
                    textAnchor={upright && !flip ? "start" : "end"}
                    fill={paintLine}
                    fontWeight={500}
                    stroke="var(--background)"
                    strokeWidth={3}
                    paintOrder="stroke"
                  >
                    {line.label}
                  </text>
                </g>
              )
            })}
            {near.map(({ one, index, point }) => (
              <circle
                key={index}
                cx={atX(point[0])}
                cy={atY(point[1])}
                r={5}
                fill={paint(one, index)}
                stroke="var(--background)"
                strokeWidth={2}
              />
            ))}
          </g>
        </svg>
      ) : (
        <div style={{ height }} />
      )}
      {/* Always takes a line, so the page doesn't move as the pointer comes and goes. */}
      <p aria-hidden="true" className="min-h-5 text-xs text-muted-foreground tabular-nums">
        {near.length
          ? `${x?.label ?? "x"} ${formatPlotNumber(near[0].point[0])}: ${near
              .map(({ one, point }) => `${series.length > 1 ? `${one.label} ` : ""}${formatPlotNumber(point[1])}`)
              .join(", ")}`
          : null}
      </p>
    </div>
  )
}

/** One horizontal bar per named thing, so long names stay readable on a phone. */
export function BarChart({ items, max, format = formatNumber }: PropsOf<"BarChart">) {
  const top = max ?? Math.max(1e-9, ...items.map((item) => Math.abs(item.value)))
  return (
    <ul className="flex min-w-0 flex-col gap-2.5">
      {items.map((item) => (
        <li key={item.label} className="min-w-0">
          <div className="flex justify-between gap-3 text-sm">
            <span className="min-w-0">{item.label}</span>
            <span className="shrink-0 font-medium tabular-nums">{format(item.value)}</span>
          </div>
          <div aria-hidden="true" className="mt-1 h-3 overflow-hidden rounded bg-muted">
            <div
              className="h-full rounded transition-[width]"
              style={{
                width: `${Math.min(100, (Math.abs(item.value) / top) * 100)}%`,
                background: colour(item.colour ?? (item.value < 0 ? "bad" : "brand")),
              }}
            />
          </div>
        </li>
      ))}
    </ul>
  )
}

/** Shared by read-only code and the editor's two layers, which must line up exactly. */
const CODE_TEXT = "font-mono text-[13px] leading-[1.6] [tab-size:2]"

/** Highlighted code; escaped by the highlighter. */
export function Code({ code, language = "" }: PropsOf<"Code">) {
  const { markup } = useMemo(() => highlightCode(code, language), [code, language])
  return (
    <pre className={cn("lab-code max-w-full overflow-x-auto rounded-lg border border-border bg-muted/50 px-4 py-3", CODE_TEXT)}>
      <code dangerouslySetInnerHTML={{ __html: markup }} />
    </pre>
  )
}

/** A text box over a highlighted copy of the same text. */
export function CodeEditor({ label, value, onChange, language = "", rows = 6, onRun }: PropsOf<"CodeEditor">) {
  const id = useId()
  const { markup } = useMemo(() => highlightCode(value, language), [language, value])

  /** Indents with Tab, and runs with Ctrl or Cmd and Enter. Escape first lets Tab leave the box. */
  const leaving = useRef(false)
  function handleKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && onRun) {
      event.preventDefault()
      onRun()
    } else if (event.key === "Tab" && !event.shiftKey && !leaving.current) {
      event.preventDefault()
      // Kept in the browser's own undo history.
      document.execCommand("insertText", false, "  ")
    }
    leaving.current = event.key === "Escape"
  }

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex min-h-8 items-center justify-between gap-3">
        <label htmlFor={id} className="text-sm font-medium">
          {label}
        </label>
        {onRun ? (
          <Button variant="primary" size="sm" onClick={onRun}>
            Run
          </Button>
        ) : null}
      </div>
      <div className="max-h-96 overflow-auto rounded-lg border border-input bg-background focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 dark:bg-card">
        <div className="relative min-w-max">
          <pre
            aria-hidden="true"
            className={cn("lab-code pointer-events-none px-3.5 py-3", CODE_TEXT)}
            style={{ minHeight: `${rows * 1.3 + 1.5}rem` }}
          >
            <code dangerouslySetInnerHTML={{ __html: `${markup}\n` }} />
          </pre>
          <textarea
            id={id}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={handleKey}
            wrap="off"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            className={cn(
              "absolute inset-0 size-full resize-none overflow-hidden bg-transparent px-3.5 py-3 whitespace-pre text-transparent caret-foreground outline-none",
              CODE_TEXT
            )}
          />
        </div>
      </div>
    </div>
  )
}
