/**
 * Reads an Excel workbook (`.xlsx`) into tables the viewer can draw.
 *
 * This is a reader for looking things up, not a spreadsheet: it keeps every
 * visible sheet's values as the sheet shows them, and leaves out charts,
 * pictures, colours and hidden sheets. Nothing is worked out again, so a
 * formula shows the answer saved with it, or the formula itself when none was.
 *
 * A sheet is only read when it is opened. Its XML is scanned rather than built
 * into a document, because a sheet of a few hundred thousand cells would
 * otherwise take many times its size in memory.
 */

import { strFromU8, unzipSync } from "fflate"

import { formatCode, formatNumber, plainNumber } from "./number-format.ts"
import { MAX_COLUMNS, tableOf, type TableCell, type TableData } from "./table.ts"

/** Largest workbook read in the browser, and the most it may unpack to. */
export const MAX_WORKBOOK_BYTES = 30_000_000
const MAX_UNZIPPED_BYTES = 200_000_000

/** Most cells kept from one sheet, and the last row one may be on. */
const MAX_CELLS = 1_000_000
const MAX_ROWS = 200_000

/** Most places kept from one sheet, counting the empty ones before full cells. */
const MAX_PLACES = 8_000_000

/** A failure whose message is written for the learner. */
export class WorkbookError extends Error {}

/** An open workbook. */
export type Workbook = {
  /** Visible sheets' names, in order. */
  sheets: string[]
  /** Reads one of them. The same sheet is only read once. */
  read: (sheet: number) => TableData
}

/** Turns XML's escapes, and Excel's own `_x000D_` ones, back into characters. */
function unescaped(text: string): string {
  return text
    .replace(/&(?:#x([0-9a-f]+)|#(\d+)|(amp|lt|gt|quot|apos));/gi, (whole, hex, decimal, name) => {
      if (name) return { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }[String(name).toLowerCase()] ?? whole
      const code = hex ? parseInt(hex, 16) : Number(decimal)
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ""
    })
    .replace(/_x([0-9a-f]{4})_/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
}

/** Reads one attribute of a tag, with or without a namespace in front of its name. */
function attribute(tag: string, name: string): string | undefined {
  const found = new RegExp(`(?:^|\\s)(?:\\w+:)?${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(tag)
  return found ? unescaped(found[1] ?? found[2]) : undefined
}

/** Finds the `>` that ends a tag, passing over any in quotes. Returns -1 when it never ends. */
function tagEnd(xml: string, from: number): number {
  for (let at = from; at < xml.length; at += 1) {
    const character = xml[at]
    if (character === ">") return at
    if (character !== '"' && character !== "'") continue
    at = xml.indexOf(character, at + 1)
    if (at < 0) return -1
  }
  return -1
}

/** One element: what is in its tag, what is inside it, and where it starts and ends. */
type XmlElement = { tag: string; inside: string; from: number; to: number }

/**
 * Goes through the elements of a name. It only ever moves forwards, and stops
 * at one that is never closed, so a damaged file can't hold up the page.
 */
function* elements(xml: string, name: string): Generator<XmlElement> {
  const opening = new RegExp(`<(?:\\w+:)?${name}(?=[\\s/>])`, "g")
  const closing = new RegExp(`</(?:\\w+:)?${name}\\s*>`, "g")
  for (let found = opening.exec(xml); found; found = opening.exec(xml)) {
    const from = found.index
    const start = opening.lastIndex
    const end = tagEnd(xml, start)
    if (end < 0) return
    if (xml[end - 1] === "/") {
      opening.lastIndex = end + 1
      yield { tag: xml.slice(start, end - 1), inside: "", from, to: end + 1 }
      continue
    }
    closing.lastIndex = end + 1
    const close = closing.exec(xml)
    if (!close) return
    opening.lastIndex = closing.lastIndex
    yield { tag: xml.slice(start, end), inside: xml.slice(end + 1, close.index), from, to: closing.lastIndex }
  }
}

/** Finds the first element of a name. */
function firstOf(xml: string, name: string): XmlElement | undefined {
  return elements(xml, name).next().value ?? undefined
}

/** Reads the words in a string, which can be in several pieces. Notes on how to pronounce it are left out. */
function stringIn(xml: string): string {
  let words = ""
  let from = 0
  for (const note of elements(xml, "rPh")) {
    words += xml.slice(from, note.from)
    from = note.to
  }
  let text = ""
  for (const { inside } of elements(words + xml.slice(from), "t")) text += inside
  return unescaped(text)
}

/** Reads a column's number from a cell's address, so `C7` is 2. */
function columnOf(address: string): number {
  let column = 0
  for (const letter of address) {
    const code = letter.charCodeAt(0) & ~32
    if (code < 65 || code > 90) break
    column = column * 26 + code - 64
  }
  return column - 1
}

/** What a sheet's cells refer to outside it. */
type Shared = { strings: string[]; formats: string[]; since1904: boolean }

/** Writes one cell as the sheet shows it. */
function readCell(tag: string, inside: string, { strings, formats, since1904 }: Shared): TableCell {
  const type = attribute(tag, "t") ?? "n"
  if (type === "inlineStr") return { text: stringIn(inside) }
  const raw = firstOf(inside, "v")?.inside
  // Some programs leave the answer there but empty. Words can really be empty.
  if (raw === undefined || (raw === "" && type === "n")) {
    const formula = firstOf(inside, "f")?.inside
    return { text: formula ? `=${unescaped(formula)}` : "" }
  }
  const value = unescaped(raw)
  if (type === "s") return { text: strings[Number(value)] ?? "" }
  if (type === "b") return { text: value.trim() === "1" ? "TRUE" : "FALSE" }
  if (type === "str" || type === "e" || type === "d") return { text: value }
  const number = Number(value)
  if (!value.trim() || Number.isNaN(number)) return { text: value }
  const format = formats[Number(attribute(tag, "s") ?? 0)]
  return { text: format ? formatNumber(number, format, since1904) : plainNumber(number), number: true }
}

/** Stands in for every empty cell before a full one. */
const BLANK: TableCell = Object.freeze({ text: "" })

/** Reads a sheet's rows, leaving blank ones in so they stay where they are. */
function readSheet(xml: string, shared: Shared): TableData {
  const rows: TableCell[][] = []
  /** Full cells kept so far, and places kept with the empty ones, which take a little room too. */
  let cells = 0
  let places = 0
  let across = 0
  for (const { tag, inside } of elements(xml, "row")) {
    const at = Number(attribute(tag, "r") ?? rows.length + 1) - 1
    if (!(at >= 0)) break
    const room = at < MAX_ROWS && cells < MAX_CELLS && places < MAX_PLACES
    const row: TableCell[] = []
    let next = 0
    let full = false
    for (const cell of elements(inside, "c")) {
      const address = attribute(cell.tag, "r")
      const column = address ? columnOf(address) : next
      next = column + 1
      if (column < 0 || column > 16_383) continue
      const shown = readCell(cell.tag, cell.inside, shared)
      if (!shown.text) continue
      // Only a row with something in it is missed.
      if (!room) return tableOf(rows, { across, cut: true })
      full = true
      across = Math.max(across, column + 1)
      // Columns past the most drawn are only counted.
      if (column >= MAX_COLUMNS) continue
      while (row.length < column) row.push(BLANK)
      row[column] = shown
      cells += 1
    }
    if (full) {
      while (rows.length < at) rows.push([])
      rows[at] = row
      places += row.length
    }
  }
  return tableOf(rows, { across })
}

/**
 * Opens a workbook.
 * @param bytes The `.xlsx` file.
 * @throws WorkbookError with a message for the learner when it can't be read.
 */
export function openWorkbook(bytes: Uint8Array): Workbook {
  if (bytes.byteLength > MAX_WORKBOOK_BYTES) throw new WorkbookError("This spreadsheet is too large to show here.")
  let files: Record<string, Uint8Array>
  let total = 0
  try {
    files = unzipSync(bytes, {
      filter: ({ name, originalSize }) => {
        if (!/^xl\/(?:workbook|sharedStrings|styles|worksheets\/[^/]+|_rels\/workbook)\.xml(?:\.rels)?$/i.test(name))
          return false
        total += originalSize
        if (total > MAX_UNZIPPED_BYTES) throw new WorkbookError("This spreadsheet is too large to show here.")
        return true
      },
    })
  } catch (error) {
    if (error instanceof WorkbookError) throw error
    throw new WorkbookError("This spreadsheet could not be read.")
  }
  const byName = new Map(Object.entries(files).map(([name, data]) => [name.toLowerCase(), data]))
  /** Reads a part of the file as text, or as nothing when it isn't there. */
  const part = (name: string) => {
    const data = byName.get(name.toLowerCase())
    return data ? strFromU8(data) : ""
  }

  const book = part("xl/workbook.xml")
  const targets = new Map<string, string>()
  for (const { tag } of elements(part("xl/_rels/workbook.xml.rels"), "Relationship"))
    targets.set(attribute(tag, "Id") ?? "", attribute(tag, "Target") ?? "")
  const sheets = [...elements(book, "sheet")].flatMap(({ tag }) => {
    if (/hidden/i.test(attribute(tag, "state") ?? "")) return []
    // `id` with a namespace links to the sheet. `sheetId` is something else.
    const target = targets.get(attribute(tag, "id") ?? "")
    const path = target?.startsWith("/") ? target.slice(1) : `xl/${target}`
    return target && byName.has(path.toLowerCase()) ? [{ name: attribute(tag, "name") ?? "", path }] : []
  })
  if (!sheets.length) throw new WorkbookError("This spreadsheet could not be read.")

  let shared: Shared | undefined
  /** Reads what every sheet shares, the first time one is opened. */
  function readShared(): Shared {
    const styles = part("xl/styles.xml")
    const own = new Map<number, string>()
    for (const { tag } of elements(styles, "numFmt"))
      own.set(Number(attribute(tag, "numFmtId")), attribute(tag, "formatCode") ?? "")
    const used = firstOf(styles, "cellXfs")?.inside ?? ""
    return {
      strings: [...elements(part("xl/sharedStrings.xml"), "si")].map(({ inside }) => stringIn(inside)),
      formats: [...elements(used, "xf")].map(({ tag }) => formatCode(Number(attribute(tag, "numFmtId") ?? 0), own)),
      since1904: /^(?:1|true)$/.test(attribute(firstOf(book, "workbookPr")?.tag ?? "", "date1904") ?? ""),
    }
  }

  const read = new Map<number, TableData>()
  return {
    sheets: sheets.map(({ name }) => name),
    read: (sheet) => {
      let table = read.get(sheet)
      if (!table) {
        shared ??= readShared()
        table = readSheet(part(sheets[sheet].path), shared)
        read.set(sheet, table)
      }
      return table
    },
  }
}
