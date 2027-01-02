"use client"

/**
 * Shows a Jupyter notebook as it was last saved: its writing, its code, and
 * what the code gave. Nothing in it is run (`lib/viewer/notebook.ts`).
 */

import { useMemo, useRef } from "react"

import { Markdown } from "@/components/ui/markdown"
import { HighlightedCode } from "@/components/ui/markdown-code"
import { TextStage, useTextPlace } from "@/components/viewer/text-stage"
import { readText, useFile, ViewerError } from "@/components/viewer/use-file"
import { ViewerFailed, ViewerLoading, ViewerNote } from "@/components/viewer/viewer-notes"
import { parseNotebook, type Notebook, type NotebookOutput } from "@/lib/viewer/notebook"

/** Most rows drawn of a table a cell gave. */
const MAX_ROWS = 200

/** Reads a notebook's bytes. */
function readNotebook(bytes: Uint8Array): Notebook {
  try {
    return parseNotebook(readText(bytes))
  } catch {
    throw new ViewerError("This notebook is damaged, so it can’t be shown.")
  }
}

/**
 * Renders the notebook.
 * @param url The route serving the `.ipynb`.
 */
export function NotebookView({ url }: { url: string }) {
  const { value: notebook, error, retry } = useFile(url, readNotebook)
  if (error) return <ViewerFailed message={error} onRetry={retry} />
  if (!notebook) return <ViewerLoading />
  if (!notebook.cells.length) return <ViewerNote title="This notebook is empty" />
  return <NotebookCells notebook={notebook} />
}

/** Draws the cells in order. */
function NotebookCells({ notebook }: { notebook: Notebook }) {
  const ref = useRef<HTMLDivElement>(null)
  useTextPlace(() => ref.current)
  return (
    <TextStage label="Notebook" className="viewer-prose">
      <div ref={ref} className="space-y-5">
        {notebook.cells.map((cell, index) =>
          cell.kind === "text" ? (
            <Markdown key={index} text={cell.text} />
          ) : (
            <div key={index} className="space-y-2">
              {cell.code ? (
                <pre className="viewer-cell viewer-code">
                  <code>
                    <HighlightedCode code={cell.code} language={notebook.language} />
                  </code>
                </pre>
              ) : null}
              {cell.outputs.map((output, place) => (
                <Output key={place} output={output} />
              ))}
            </div>
          )
        )}
      </div>
    </TextStage>
  )
}

/** Draws something a cell gave. */
function Output({ output }: { output: NotebookOutput }) {
  if (output.kind === "picture")
    return (
      // eslint-disable-next-line @next/next/no-img-element -- a picture saved inside the notebook, which next/image can't use.
      <img src={output.src} alt="Result of the code above" className="max-w-full rounded-lg bg-white" />
    )
  if (output.kind === "maths") return <Markdown text={output.text} />
  if (output.kind === "table") return <TableOutput html={output.html} text={output.text} />
  return <pre className={output.kind === "error" ? "viewer-result text-destructive" : "viewer-result"}>{output.text}</pre>
}

/** Takes the words out of a table's markup, which is never put on the page itself. */
function rowsOf(html: string): { heading: boolean; cells: string[] }[] {
  const table = new DOMParser().parseFromString(html, "text/html").querySelector("table")
  return [...(table?.rows ?? [])].map((row) => ({
    heading: row.parentElement?.tagName === "THEAD",
    cells: [...row.cells].map((cell) => cell.textContent?.trim() ?? ""),
  }))
}

/** Draws a table a cell gave, such as a data frame. */
function TableOutput({ html, text }: { html: string; text: string }) {
  const rows = useMemo(() => rowsOf(html), [html])
  if (!rows.length) return <pre className="viewer-result">{text}</pre>
  return (
    <div className="chat-markdown">
      <div className="overflow-x-auto">
        <table className="tabular-nums">
          <tbody>
            {rows.slice(0, MAX_ROWS).map(({ heading, cells }, index) => (
              <tr key={index}>
                {cells.map((cell, column) =>
                  heading ? <th key={column}>{cell}</th> : <td key={column}>{cell}</td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > MAX_ROWS ? (
        <p className="text-[15px] text-muted-foreground">{(rows.length - MAX_ROWS).toLocaleString()} more rows</p>
      ) : null}
    </div>
  )
}
