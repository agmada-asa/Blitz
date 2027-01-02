/**
 * Reads comma or tab separated text into rows, and works out how wide and tall
 * to draw a table, so the viewer only has to draw the rows on screen.
 * Everything here is plain data, so it can be tested without a DOM.
 */

/** One cell as it is shown. */
export type TableCell = {
  text: string
  /** Numbers and dates line up on the right. */
  number?: boolean
}

/** A table to draw. Rows can be shorter than the widest one. */
export type TableData = {
  rows: TableCell[][]
  columns: number
  /** Whether the first row names the columns, and so stays at the top. */
  heading: boolean
  /** Columns past the most that are drawn. */
  hiddenColumns: number
  /** Whether there are more rows than could be kept. */
  cut: boolean
}

/** Most columns drawn. Spreadsheets can have sixteen thousand. */
export const MAX_COLUMNS = 200

/** The narrowest and widest column, and the padding beside its text, in characters. */
const LEAST_WIDTH = 4
const MOST_WIDTH = 44
const CELL_PADDING = 3

/** Most lines one row is given. */
const MOST_LINES = 12

/** The height of a line, and of the space above and below it, in pixels at 100%. */
export const LINE_HEIGHT = 22
export const ROW_PADDING = 16

/** What looks like a number in text: signs, grouping, decimals, a currency or a percentage. */
const NUMBER = /^[-+(]? ?[£$€¥]? ?(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d+)?(?:e[-+]?\d+)? ?%? ?\)?$/i

/** The longest text that could be one, in characters. */
const LONGEST_NUMBER = 40

/** Whether text is a number, for lining it up. */
export function looksNumeric(text: string): boolean {
  const own = text.trim()
  return own.length <= LONGEST_NUMBER && /\d/.test(own) && NUMBER.test(own)
}

/**
 * Finds what separates the values, from the first lines: the one of comma, tab,
 * semicolon and bar that is there most.
 */
export function separatorOf(text: string): string {
  const start = text.slice(0, 4_000).replace(/"(?:[^"]|"")*"/g, "")
  let best = ","
  let most = 0
  for (const mark of [",", "\t", ";", "|"]) {
    const count = start.split(mark).length - 1
    if (count > most) {
      most = count
      best = mark
    }
  }
  return best
}

/**
 * Splits separated text into rows. Values in quotes can hold the separator, new
 * lines and doubled quotes. Blank lines are left out.
 */
export function parseSeparated(text: string, separator = separatorOf(text)): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let value = ""
  let quoted = false
  const body = text.replace(/^\uFEFF/, "")
  /** Ends a line, unless there is nothing on it. */
  function endRow(): void {
    row.push(value)
    value = ""
    if (row.length > 1 || row[0]) rows.push(row)
    row = []
  }
  for (let at = 0; at < body.length; at += 1) {
    const character = body[at]
    if (quoted) {
      if (character !== '"') value += character
      else if (body[at + 1] === '"') {
        value += '"'
        at += 1
      } else quoted = false
    } else if (character === '"' && !value) quoted = true
    else if (character === separator) {
      row.push(value)
      value = ""
    } else if (character === "\n" || character === "\r") {
      if (character === "\r" && body[at + 1] === "\n") at += 1
      endRow()
    } else value += character
  }
  if (value || row.length) endRow()
  return rows
}

/** Whether a first row names the columns: every value is there, and none is a number. */
function isHeading(row: readonly TableCell[] | undefined, columns: number): boolean {
  return Boolean(row && row.length === columns && row.every((cell) => cell.text.trim() && !cell.number))
}

/**
 * Makes a table of rows, leaving out empty columns at the end and any past the most drawn.
 * @param options.across How many columns there were, when the rows were made narrower already.
 * @param options.cut Whether rows were left out at the end.
 */
export function tableOf(rows: TableCell[][], { across = 0, cut = false } = {}): TableData {
  let widest = across
  for (const row of rows)
    for (let column = row.length - 1; column >= widest; column -= 1)
      if (row[column]?.text) {
        widest = column + 1
        break
      }
  const columns = Math.min(widest, MAX_COLUMNS)
  return {
    rows,
    columns,
    heading: rows.length > 1 && columns > 0 && isHeading(rows[0]?.slice(0, columns), columns),
    hiddenColumns: widest - columns,
    cut,
  }
}

/** Reads separated text as a table. */
export function parseTable(text: string): TableData {
  return tableOf(
    parseSeparated(text).map((row) => row.map((value) => ({ text: value, number: looksNumeric(value) })))
  )
}

/** The widths and row positions a table is drawn with. */
export type TableSizes = {
  /** Each column's width, in characters. */
  widths: number[]
  /** Where each row starts, in pixels at 100%, with the total height last. */
  tops: Float64Array
}

/** Counts the lines a value takes in a column. */
function linesIn(text: string, width: number): number {
  let lines = 0
  for (const line of text.split("\n")) lines += Math.max(1, Math.ceil(line.length / (width - CELL_PADDING)))
  return lines
}

/** Works out every column's width and every row's height from the values in them. */
export function sizeTable({ rows, columns }: TableData): TableSizes {
  const widths = new Array<number>(columns).fill(LEAST_WIDTH)
  for (const row of rows)
    for (let column = 0; column < Math.min(columns, row.length); column += 1)
      if (row[column]?.text && widths[column] < MOST_WIDTH)
        for (const line of row[column].text.split("\n"))
          widths[column] = clampWidth(Math.max(widths[column], line.length + CELL_PADDING))
  const tops = new Float64Array(rows.length + 1)
  rows.forEach((row, index) => {
    let lines = 1
    for (let column = 0; column < Math.min(columns, row.length); column += 1)
      if (row[column]?.text) lines = Math.max(lines, linesIn(row[column].text, widths[column]))
    tops[index + 1] = tops[index] + Math.min(lines, MOST_LINES) * LINE_HEIGHT + ROW_PADDING
  })
  return { widths, tops }
}

/** Keeps a column's width within its limits. */
function clampWidth(width: number): number {
  return Math.min(MOST_WIDTH, Math.max(LEAST_WIDTH, width))
}

/** Finds the row at a height, by halving. */
export function rowAt(tops: Float64Array, height: number): number {
  let low = 0
  let high = Math.max(0, tops.length - 2)
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (tops[middle] <= height) low = middle
    else high = middle - 1
  }
  return low
}

/** Letters and digits only, for comparing a row with a passage whose separators were kept or lost. */
function bare(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "")
}

/**
 * Finds the rows a cited passage is made of.
 * @returns The rows' numbers, in order; empty when none is in it.
 */
export function rowsInPassage({ rows }: TableData, passage: string): number[] {
  const wanted = bare(passage)
  if (!wanted) return []
  const found: number[] = []
  let from = 0
  rows.forEach((row, index) => {
    const own = bare(row.map((cell) => cell.text).join(""))
    // A row of a few characters could be anywhere.
    if (own.length < 4) return
    const at = wanted.indexOf(own, from)
    if (at < 0) return
    from = at + own.length
    found.push(index)
  })
  return found
}
