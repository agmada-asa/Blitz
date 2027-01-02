/**
 * Reads a Jupyter notebook (`.ipynb`) into the cells the viewer draws: writing,
 * code, and what the code gave when it was last run. Nothing in it is run.
 * Results that are web pages are never drawn as such, since a notebook can come
 * from anywhere: a table in one is kept as a table, and the rest as its text.
 */

/** Something a code cell gave. */
export type NotebookOutput =
  | { kind: "text"; text: string }
  | { kind: "error"; text: string }
  | { kind: "picture"; src: string }
  | { kind: "maths"; text: string }
  /** Markup to take a table's words from, and the same as text when it has none. */
  | { kind: "table"; html: string; text: string }

/** One cell. */
export type NotebookCell =
  | { kind: "text"; text: string }
  | { kind: "code"; code: string; outputs: NotebookOutput[] }

/** A notebook, ready to draw. */
export type Notebook = { language: string; cells: NotebookCell[] }

/** Longest text kept from one result, in characters. */
const MAX_OUTPUT = 40_000

/** Colour codes a terminal reads, which show as junk anywhere else. */
const TERMINAL_CODES = /\u001b\[[0-9;]*[A-Za-z]/g

/** Joins text a notebook stores as one string or as a list of lines. */
function joined(value: unknown): string {
  if (Array.isArray(value)) return value.filter((line) => typeof line === "string").join("")
  return typeof value === "string" ? value : ""
}

/** Reads a value as an object, or as an empty one. */
function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

/** Takes terminal codes out of a result, and its end off when it is very long. */
function tidy(text: string): string {
  const plain = text.replace(TERMINAL_CODES, "").replace(/\s+$/, "")
  return plain.length > MAX_OUTPUT ? `${plain.slice(0, MAX_OUTPUT)}\n…` : plain
}

/** Reads one result, taking the best of the forms it is stored in. */
function readOutput(value: unknown): NotebookOutput | null {
  const output = record(value)
  if (output.output_type === "stream") {
    const text = tidy(joined(output.text))
    return text ? { kind: "text", text } : null
  }
  if (output.output_type === "error" || output.output_type === "pyerr") {
    const trace = Array.isArray(output.traceback) ? output.traceback.filter((line) => typeof line === "string").join("\n") : ""
    return { kind: "error", text: tidy(trace || `${joined(output.ename)}: ${joined(output.evalue)}`) }
  }
  // Older notebooks keep the forms on the result itself, under shorter names.
  const data = output.data ? record(output.data) : output
  for (const [name, type] of [["image/png", "image/png"], ["png", "image/png"], ["image/jpeg", "image/jpeg"], ["jpeg", "image/jpeg"]]) {
    const picture = joined(data[name]).replace(/\s+/g, "")
    if (picture && /^[A-Za-z0-9+/=]+$/.test(picture)) return { kind: "picture", src: `data:${type};base64,${picture}` }
  }
  const drawing = joined(data["image/svg+xml"] ?? data.svg)
  // As a picture, a drawing can't run scripts or fetch anything.
  if (drawing) return { kind: "picture", src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(drawing)}` }
  const text = tidy(joined(data["text/plain"] ?? data.text))
  const html = joined(data["text/html"] ?? data.html)
  if (/<table[\s>]/i.test(html) && html.length < 2_000_000) return { kind: "table", html, text }
  const maths = joined(data["text/latex"] ?? data.latex)
  if (maths) return { kind: "maths", text: maths }
  const writing = joined(data["text/markdown"])
  if (writing) return { kind: "maths", text: writing }
  return text ? { kind: "text", text } : null
}

/**
 * Reads a notebook.
 * @param source The file's text.
 * @throws When it isn't a notebook.
 */
export function parseNotebook(source: string): Notebook {
  const book = record(JSON.parse(source))
  const sheets = Array.isArray(book.worksheets) ? book.worksheets : []
  const list = Array.isArray(book.cells) ? book.cells : record(sheets[0]).cells
  if (!Array.isArray(list)) throw new Error("Not a notebook")
  const metadata = record(book.metadata)
  const language =
    joined(record(metadata.language_info).name) || joined(record(metadata.kernelspec).language) || "python"
  const cells = list.flatMap((value): NotebookCell[] => {
    const cell = record(value)
    const text = joined(cell.source ?? cell.input)
    if (cell.cell_type === "code") {
      const outputs = (Array.isArray(cell.outputs) ? cell.outputs : []).flatMap((output) => readOutput(output) ?? [])
      return text.trim() || outputs.length ? [{ kind: "code", code: text.replace(/\s+$/, ""), outputs }] : []
    }
    if (!text.trim()) return []
    // Older notebooks have a kind of cell for each size of heading.
    if (cell.cell_type === "heading")
      return [{ kind: "text", text: `${"#".repeat(Math.min(6, Math.max(1, Number(cell.level) || 1)))} ${text}` }]
    return [{ kind: "text", text }]
  })
  return { language, cells }
}
