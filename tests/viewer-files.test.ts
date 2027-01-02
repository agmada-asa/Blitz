/** Checks how the file viewer reads tables, workbooks, notebooks and code, and which view each file gets. */

import assert from "node:assert/strict"
import test from "node:test"
import { strToU8, zipSync } from "fflate"

import { highlightCode } from "../lib/code-highlight.ts"
import { sourceTypeLabel } from "../lib/source-display.ts"
import { fileView } from "../lib/source-viewers.ts"
import { transcriptLines } from "../lib/transcript.ts"
import { codeLines } from "../lib/viewer/code-lines.ts"
import { parseNotebook } from "../lib/viewer/notebook.ts"
import { formatNumber, plainNumber } from "../lib/viewer/number-format.ts"
import { looksNumeric, parseSeparated, parseTable, rowAt, rowsInPassage, sizeTable } from "../lib/viewer/table.ts"
import { openWorkbook, WorkbookError } from "../lib/viewer/workbook.ts"

/** Returns the view for a saved file. */
const viewOf = (filename: string, options: { mimeType?: string; text?: number; kept?: boolean } = {}) =>
  fileView({
    filename,
    mimeType: options.mimeType,
    fileUrl: options.kept === false ? undefined : "/file",
    textLength: options.text ?? 0,
  })

test("each kind of file gets its own view", () => {
  assert.equal(viewOf("Notes.pdf"), "pdf")
  assert.equal(viewOf("Slides.PPTX"), "slides")
  assert.equal(viewOf("Brief.docx"), "document")
  assert.equal(viewOf("Map.PNG"), "picture")
  assert.equal(viewOf("photo", { mimeType: "image/jpeg" }), "picture")
  assert.equal(viewOf("Survey.xlsx"), "workbook")
  assert.equal(viewOf("Ports.csv", { text: 20 }), "table")
  assert.equal(viewOf("Lab.ipynb"), "notebook")
  assert.equal(viewOf("Lecture.vtt", { text: 20 }), "captions")
  assert.equal(viewOf("window.py", { text: 20 }), "code")
  assert.equal(viewOf("Notes.md", { text: 20 }), "markdown")
  assert.equal(viewOf("Article.html", { text: 20 }), "web")
  assert.equal(viewOf("List.txt", { text: 20 }), "text")
  assert.equal(viewOf("Plan.key"), "none")
})

test("a file that wasn't kept shows what there is of it", () => {
  assert.equal(viewOf("Notes.pdf", { kept: false, text: 20 }), "text")
  assert.equal(viewOf("Lecture.vtt", { kept: false, text: 20 }), "text")
  assert.equal(viewOf("Brief.docx", { kept: false, text: 20 }), "markdown")
  assert.equal(viewOf("Map.png", { kept: false }), "none")
  assert.equal(fileView({ filename: "A page", textLength: 0, webAddress: true }), "link")
  // Names of built-in properties aren't file types.
  assert.equal(viewOf("odd.constructor"), "none")
})

test("files are named by what they are", () => {
  assert.equal(sourceTypeLabel({ filename: "Survey.xlsx" }), "Spreadsheet")
  assert.equal(sourceTypeLabel({ filename: "Ports.csv", kind: "text" }), "Table")
  assert.equal(sourceTypeLabel({ filename: "window.py", kind: "text" }), "Code")
  assert.equal(sourceTypeLabel({ filename: "Lecture.srt", kind: "text" }), "Subtitles")
  assert.equal(sourceTypeLabel({ filename: "Map.jpg" }), "Picture")
  assert.equal(sourceTypeLabel({ filename: "Lab.ipynb" }), "Notebook")
})

test("separated values keep quotes, separators and new lines inside them", () => {
  assert.deepEqual(parseSeparated('a,b\r\n"x, y","say ""hi""\nthere"\n\n1,'), [
    ["a", "b"],
    ["x, y", 'say "hi"\nthere'],
    ["1", ""],
  ])
  assert.deepEqual(parseSeparated("a;b;c\n1,5;2;3"), [["a", "b", "c"], ["1,5", "2", "3"]])
  assert.deepEqual(parseSeparated("\uFEFFname\tport\nssh\t22"), [["name", "port"], ["ssh", "22"]])
  assert.deepEqual(parseSeparated(""), [])
})

test("a first row of names stays as the heading, and numbers line up", () => {
  const table = parseTable("Service,Port\nSSH,22\nHTTP,80")
  assert.equal(table.heading, true)
  assert.equal(table.rows[1][1].number, true)
  assert.equal(parseTable("1,2\n3,4").heading, false)
  assert.ok(looksNumeric("-1,234.50") && looksNumeric("12%") && looksNumeric("£3"))
  assert.ok(!looksNumeric("10.0.0.1") && !looksNumeric("2026-01-02") && !looksNumeric("-"))
})

test("a table's rows can be found by height, and by a cited passage", () => {
  const table = parseTable(`Service,Port\n${Array.from({ length: 500 }, (_, index) => `Service ${index},${index}`).join("\n")}`)
  const { tops } = sizeTable(table)
  assert.equal(rowAt(tops, 0), 0)
  assert.equal(rowAt(tops, tops[300] + 1), 300)
  assert.equal(rowAt(tops, 1e9), 500)
  assert.deepEqual(rowsInPassage(table, "Service 41,41\nService 42,42"), [42, 43])
  assert.deepEqual(rowsInPassage(table, ""), [])
})

test("numbers show as Excel would show them", () => {
  assert.equal(formatNumber(0.256, "0.0%"), "25.6%")
  assert.equal(formatNumber(1234567.5, "#,##0.00"), "1,234,567.50")
  assert.match(formatNumber(46024, "yyyy-mm-dd"), /^2026-01-02$/)
  assert.equal(plainNumber(0.1 + 0.2), "0.3")
})

test("numbers in formats that scale, pad or can't be followed are never wrong", () => {
  assert.equal(formatNumber(1_234_567, '0.0,,"M"'), "1.2M")
  assert.equal(formatNumber(1_234_567, "#,##0,"), "1,235")
  assert.equal(formatNumber(1_234, "00000"), "01234")
  assert.equal(formatNumber(12, '0" Q10"'), "12 Q10")
  assert.equal(formatNumber(0.5, "# ?/?"), "0.5")
  assert.equal(formatNumber(123_456_789, "000-00-0000"), "123456789")
  // A format can start at the decimal point.
  assert.equal(formatNumber(0.25, ".00"), "0.25")
  assert.equal(formatNumber(3.14, "$.00"), "$3.14")
  assert.equal(formatNumber(0.256, ".0%"), "25.6%")
})

test("a format with conditions is used for the numbers that meet them", () => {
  const code = '[>=1000000]0.0,,"M";[>=1000]0.0,"K";0'
  assert.equal(formatNumber(2_500_000, code), "2.5M")
  assert.equal(formatNumber(1_500, code), "1.5K")
  assert.equal(formatNumber(500, code), "500")
  assert.equal(formatNumber(-1_500, code), "-1500")
  assert.equal(formatNumber(0.5, "[Red][<1]0.00;0"), "0.50")
  assert.equal(formatNumber(12, '[>100]0"!"'), "12")
})

test("text padded with spaces is checked for a number at once", () => {
  assert.equal(looksNumeric("   1,204.5  "), true)
  assert.equal(looksNumeric("( £12 )"), true)
  const began = performance.now()
  assert.equal(looksNumeric(`${" ".repeat(5_000)}Week 1${" ".repeat(5_000)}x`), false)
  assert.equal(looksNumeric(`1${" ".repeat(5_000)}x`), false)
  assert.ok(performance.now() - began < 200)
})

/** Makes a workbook of one sheet from the markup of its rows. */
function sheetOf(rows: string) {
  const book = zipSync({
    "xl/workbook.xml": strToU8('<workbook><sheets><sheet name="One" r:id="r1"/></sheets></workbook>'),
    "xl/_rels/workbook.xml.rels": strToU8('<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/></Relationships>'),
    "xl/worksheets/sheet1.xml": strToU8(`<worksheet><sheetData>${rows}</sheetData></worksheet>`),
  })
  return openWorkbook(book).read(0)
}

test("cells far to the right are counted without room being made for them", () => {
  const { rows, columns, hiddenColumns } = sheetOf(
    '<row r="1"><c r="A1"><v>1</v></c><c r="XFD1"><v>2</v></c></row><row r="2"><c r="XFD2"><v>3</v></c></row>'
  )
  assert.equal(rows.length, 2)
  assert.equal(rows[0].length, 1)
  assert.equal(columns, 200)
  assert.equal(hiddenColumns, 16_184)
})

test("a wide sheet with few full cells keeps its rows, and one that is too long says so", () => {
  const wide = sheetOf(
    Array.from({ length: 12_000 }, (_, row) => `<row r="${row + 1}"><c r="A${row + 1}"><v>1</v></c><c r="EU${row + 1}"><v>2</v></c></row>`).join("")
  )
  assert.equal(wide.rows.length, 12_000)
  assert.equal(wide.cut, false)
  const long = sheetOf('<row r="1"><c r="A1"><v>1</v></c></row><row r="200001"><c r="A200001"><v>2</v></c></row>')
  assert.equal(long.rows.length, 1)
  assert.equal(long.cut, true)
  // Rows with only a style to them aren't missed.
  assert.equal(sheetOf('<row r="1"><c r="A1"><v>1</v></c></row><row r="200001"><c r="A200001" s="1"/></row>').cut, false)
})

test("a damaged sheet is given up on at once", () => {
  const began = performance.now()
  assert.equal(sheetOf("<row>".repeat(40_000)).rows.length, 0)
  assert.equal(sheetOf(`<row r="1"><c r="A1">${"<v>".repeat(40_000)}</c></row>`).rows.length, 0)
  assert.equal(sheetOf(`<row r="1"${" ".repeat(40_000)}`).rows.length, 0)
  assert.ok(performance.now() - began < 1_000)
  // A bracket in quotes doesn't end a tag.
  assert.equal(sheetOf('<row r="1" note="a > b"><c r="A1"><v>7</v></c></row>').rows[0][0].text, "7")
})

/** Makes a small workbook with a hidden sheet. */
function workbook(): Uint8Array {
  const sheet = (rows: string) => strToU8(`<worksheet><sheetData>${rows}</sheetData></worksheet>`)
  return zipSync({
    "xl/workbook.xml": strToU8(
      '<workbook><sheets><sheet name="Delay &amp; loss" sheetId="1" r:id="r1"/><sheet name="Secret" sheetId="2" state="hidden" r:id="r2"/></sheets></workbook>'
    ),
    "xl/_rels/workbook.xml.rels": strToU8(
      '<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/><Relationship Id="r2" Target="worksheets/sheet2.xml"/></Relationships>'
    ),
    "xl/sharedStrings.xml": strToU8("<sst><si><t>Link</t></si><si><r><t>Delay</t></r><r><t> (ms)</t></r></si></sst>"),
    "xl/worksheets/sheet1.xml": sheet(
      '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="3"><c r="A3" t="inlineStr"><is><t>A to B</t></is></c><c r="B3"><f>1+1</f><v>2</v></c></row><row r="4"><c r="A4"><f>B3*2</f><v></v></c><c r="B4" t="str"><f>A9</f><v></v></c></row>'
    ),
    "xl/worksheets/sheet2.xml": sheet(""),
  })
}

test("a workbook's visible sheets are read, with empty rows kept in place", () => {
  const book = openWorkbook(workbook())
  assert.deepEqual(book.sheets, ["Delay & loss"])
  const { rows, columns } = book.read(0)
  assert.equal(columns, 2)
  assert.deepEqual(rows[0].map(({ text }) => text), ["Link", "Delay (ms)"])
  assert.equal(rows[2][0].text, "A to B")
  assert.equal(rows[2][1].text, "2")
  // A formula nothing worked out shows itself, and one that came to no words stays empty.
  assert.equal(rows[3][0].text, "=B3*2")
  assert.equal(rows[3][1]?.text ?? "", "")
  assert.throws(() => openWorkbook(strToU8("not a workbook")), WorkbookError)
})

test("a notebook's results never bring their own markup or scripts", () => {
  const book = parseNotebook(
    JSON.stringify({
      metadata: { language_info: { name: "python" } },
      cells: [
        { cell_type: "markdown", source: ["# Title\n", "Words"] },
        {
          cell_type: "code",
          source: "x",
          outputs: [
            { output_type: "stream", text: ["\u001b[31mred\u001b[0m\n"] },
            { output_type: "display_data", data: { "text/html": "<script>alert(1)</script>", "text/plain": "plain" } },
            { output_type: "display_data", data: { "image/png": '"><script>' , "text/plain": "no picture" } },
          ],
        },
      ],
    })
  )
  assert.equal(book.cells[0].kind, "text")
  assert.deepEqual(book.cells[1], {
    kind: "code",
    code: "x",
    outputs: [
      { kind: "text", text: "red" },
      { kind: "text", text: "plain" },
      { kind: "text", text: "no picture" },
    ],
  })
  assert.throws(() => parseNotebook('{"cells": 3}'))
  assert.throws(() => parseNotebook("nope"))
})

test("coloured code is cut into lines that each keep their colour", () => {
  const source = '"""One\ntwo"""\nx = 1\n'
  const lines = codeLines(highlightCode(source, "python").markup)
  assert.equal(lines.length, 3)
  assert.match(lines[1], /^<span class="hljs-string">two/)
  for (const line of lines)
    assert.equal(line.match(/<span/g)?.length ?? 0, line.match(/<\/span>/g)?.length ?? 0)
  assert.deepEqual(codeLines(""), [""])
})

test("subtitles keep a time for every line, without the words that roll over", () => {
  const lines = transcriptLines(
    "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHello there\n\n00:01:05.000 --> 00:01:06.000\nAnother line\n"
  )
  assert.deepEqual(lines, [
    { start: 1, text: "Hello there" },
    { start: 65, text: "Another line" },
  ])
})
