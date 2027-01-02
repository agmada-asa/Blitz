"use client"

/**
 * Shows spreadsheets and comma separated files as tables. The heading and the
 * row numbers stay at the edges as the rest scrolls, and only the rows near the
 * window are on the page, so a file of any length opens at once.
 */

import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react"

import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { TextStage } from "@/components/viewer/text-stage"
import { readText, useFile, ViewerError } from "@/components/viewer/use-file"
import { useViewerRoom } from "@/components/viewer/viewer-context"
import { ViewerFailed, ViewerLoading, ViewerNote } from "@/components/viewer/viewer-notes"
import { linkedWordsMatcher } from "@/lib/search"
import { cn } from "@/lib/utils"
import {
  LINE_HEIGHT,
  parseTable,
  ROW_PADDING,
  rowAt,
  rowsInPassage,
  sizeTable,
  type TableCell,
  type TableData,
} from "@/lib/viewer/table"
import { openWorkbook, WorkbookError, type Workbook } from "@/lib/viewer/workbook"

/** Rows kept on the page past each end of the window, and how many it moves on by. */
const ROWS_PAST = 24
const ROWS_STEP = 8

/** Reads separated text as a table. */
function readSeparated(bytes: Uint8Array): TableData {
  return parseTable(readText(bytes))
}

/**
 * Shows a comma or tab separated file.
 * @param url The route serving it. Without one, `text` is all there is of it.
 */
export function SeparatedView({ url, text }: { url?: string; text: string }) {
  return url ? <SeparatedFile url={url} /> : <SeparatedText text={text} />
}

/** Fetches a file, and shows its table. */
function SeparatedFile({ url }: { url: string }) {
  const { value: table, error, retry } = useFile(url, readSeparated)
  if (error) return <ViewerFailed message={error} onRetry={retry} />
  if (!table) return <ViewerLoading />
  return <TableRows table={table} />
}

/** Shows the table in text there already is. */
function SeparatedText({ text }: { text: string }) {
  const table = useMemo(() => parseTable(text), [text])
  return <TableRows table={table} />
}

/** Opens a workbook, passing on what it says about one it can't. */
function readWorkbook(bytes: Uint8Array): Workbook {
  try {
    return openWorkbook(bytes)
  } catch (error) {
    throw error instanceof WorkbookError ? new ViewerError(error.message) : error
  }
}

/**
 * Shows an Excel workbook, with a tab for each sheet when it has several.
 * @param url The route serving the `.xlsx`.
 */
export function WorkbookView({ url }: { url: string }) {
  const { value: workbook, error, retry } = useFile(url, readWorkbook)
  if (error) return <ViewerFailed message={error} onRetry={retry} />
  if (!workbook) return <ViewerLoading />
  return <Sheets key={url} workbook={workbook} />
}

/** Reads a sheet, or says why it can't be. */
function sheetOf(workbook: Workbook, sheet: number): { table?: TableData; error?: string } {
  try {
    return { table: workbook.read(sheet) }
  } catch (error) {
    return { error: error instanceof WorkbookError ? error.message : "This sheet could not be shown." }
  }
}

/** Shows one sheet at a time. */
function Sheets({ workbook }: { workbook: Workbook }) {
  const [sheet, setSheet] = useState(0)
  const { table, error } = useMemo(() => sheetOf(workbook, sheet), [workbook, sheet])
  const several = workbook.sheets.length > 1
  return (
    <>
      {table ? (
        <TableRows key={sheet} table={table} name={workbook.sheets[sheet]} />
      ) : (
        <ViewerNote title="This sheet can’t be shown" detail={error} />
      )}
      {several ? (
        <Tabs
          value={String(sheet)}
          onValueChange={(value) => setSheet(Number(value))}
          className="viewer-controls viewer-sheets"
        >
          <TabsList aria-label="Sheets" className="h-11 rounded-full p-1 floating">
            {workbook.sheets.map((name, index) => (
              <TabsTrigger key={index} value={String(index)} className="h-9 rounded-full px-4 text-[15px]">
                {name}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      ) : null}
    </>
  )
}

/** Finds the row with the most of the words searched for, the first of them when several have as many. */
function rowWith(table: TableData, matcher: RegExp): number | undefined {
  let best: number | undefined
  let most = 0
  table.rows.forEach((row, index) => {
    const said = row.map(({ text }) => text).join(" ")
    const found = new Set([...said.matchAll(matcher)].map(([word]) => word.toLowerCase())).size
    if (found <= most) return
    most = found
    best = index
  })
  return best
}

/** Draws a table's rows near the window. */
function TableRows({ table, name }: { table: TableData; name?: string }) {
  const { controls, place, onQuote } = useViewerRoom()
  const boxRef = useRef<HTMLDivElement>(null)
  const { widths, tops } = useMemo(() => sizeTable(table), [table])
  const { rows, heading, hiddenColumns, cut } = table
  const first = heading ? 1 : 0
  const [near, setNear] = useState({ from: first, to: Math.min(rows.length, first + 60) })
  const marked = useMemo(() => new Set(place.quote ? rowsInPassage(table, place.quote) : []), [table, place.quote])
  const matcher = useMemo(() => linkedWordsMatcher(place.words) ?? undefined, [place.words])
  /** The heading, with the name of a column of numbers over them on the right. */
  const names = useMemo(
    () => (heading ? rows[0].map((cell, column) => ({ ...cell, number: rows[1]?.[column]?.number })) : []),
    [rows, heading]
  )

  /** Works out which rows are near the window, a few at a time. */
  const look = useCallback(() => {
    const box = boxRef.current
    if (!box?.clientHeight) return
    // Far down a long table, half a percent out is a whole window of rows.
    const { scale } = controls
    const from = rowAt(tops, box.scrollTop / scale) - ROWS_PAST
    const to = rowAt(tops, (box.scrollTop + box.clientHeight) / scale) + ROWS_PAST
    const next = {
      from: Math.max(first, Math.floor(from / ROWS_STEP) * ROWS_STEP),
      to: Math.min(rows.length, Math.ceil(to / ROWS_STEP) * ROWS_STEP),
    }
    setNear((now) => (now.from === next.from && now.to === next.to ? now : next))
  }, [controls, tops, rows.length, first])

  // Goes to what was cited or searched for.
  useLayoutEffect(() => {
    const box = boxRef.current
    if (!box) return
    const row = place.quote ? [...marked][0] : matcher ? rowWith(table, matcher) : undefined
    if (place.quote) onQuote(marked.size > 0)
    if (row !== undefined) box.scrollTop = Math.max(0, tops[row] - box.clientHeight / 3)
    look()
  }, [table, tops, marked, matcher, place.quote, onQuote, look])

  if (!table.columns) return <ViewerNote title={name ? `${name} is empty` : "This table is empty"} />
  const numbers = String(rows.length).length + 3
  const style = {
    "--columns": `${numbers}ch ${widths.map((width) => `${width}ch`).join(" ")}`,
    // The rows don't give it a width themselves, each being put in its own place.
    width: `${widths.reduce((total, width) => total + width, numbers)}ch`,
    height: tops[rows.length],
  } as CSSProperties
  const shown = rows.slice(near.from, near.to)
  return (
    <TextStage ref={boxRef} whole label={name ?? "Table"} onScroll={look}>
      <div
        role="table"
        aria-label={name ?? "Table"}
        aria-rowcount={rows.length}
        aria-colcount={table.columns}
        className="viewer-rows"
        style={style}
      >
        {heading ? <Row cells={names} row={0} columns={table.columns} heading top={0} height={tops[1]} /> : null}
        {shown.map((cells, index) => {
          const row = near.from + index
          return (
            <Row
              key={row}
              cells={cells}
              row={row}
              columns={table.columns}
              first={first}
              top={tops[row]}
              height={tops[row + 1] - tops[row]}
              marked={marked.has(row)}
              matcher={matcher}
            />
          )
        })}
      </div>
      {hiddenColumns || cut ? (
        <p className="viewer-more sticky left-0 px-4 py-3 text-[15px] text-pretty text-muted-foreground">
          {cut ? `Only the first ${rows.length.toLocaleString()} rows are shown. ` : ""}
          {hiddenColumns ? `${hiddenColumns.toLocaleString()} more columns aren’t shown. ` : ""}
          Open the file in its own app to see the rest.
        </p>
      ) : null}
    </TextStage>
  )
}

/** Draws one row, with its number beside it. */
const Row = memo(function Row({
  cells,
  row,
  columns,
  first = 0,
  top,
  height,
  heading = false,
  marked = false,
  matcher,
}: {
  cells: TableCell[]
  row: number
  columns: number
  /** The first row that is numbered. */
  first?: number
  top: number
  height: number
  heading?: boolean
  marked?: boolean
  matcher?: RegExp
}) {
  const lines = Math.max(1, Math.round((height - ROW_PADDING) / LINE_HEIGHT))
  return (
    <div
      role="row"
      aria-rowindex={row + 1}
      data-heading={heading || undefined}
      data-marked={marked || undefined}
      className="viewer-row"
      style={{ top, height }}
    >
      <span role="rowheader" className="viewer-row-number">
        {heading ? "" : row - first + 1}
      </span>
      {Array.from({ length: columns }, (_, column) => {
        const cell = cells[column]
        return (
          <span
            key={column}
            role={heading ? "columnheader" : "cell"}
            className={cn(
              "viewer-cell-text",
              cell?.number && "text-right",
              cell?.text && matcher && cell.text.search(matcher) >= 0 && "viewer-found"
            )}
          >
            <span style={{ WebkitLineClamp: lines }}>{cell?.text}</span>
          </span>
        )
      })}
    </div>
  )
})
