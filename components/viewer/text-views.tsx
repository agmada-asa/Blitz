"use client"

/** Shows the other files that are words: saved web pages, subtitles and code. */

import DOMPurify from "dompurify"
import { useCallback, useMemo } from "react"

import { CodeMarkup } from "@/components/ui/markdown-code"
import { PlainView, Words } from "@/components/viewer/prose-views"
import { readText, useFile } from "@/components/viewer/use-file"
import { ViewerFailed, ViewerLoading, ViewerNote } from "@/components/viewer/viewer-notes"
import { highlightCode } from "@/lib/code-highlight"
import { markdownHref } from "@/lib/markdown"
import { CODE_LANGUAGES, extensionOf } from "@/lib/source-viewers"
import { formatTranscriptTime, transcriptLines } from "@/lib/transcript"
import { codeLines, MAX_COLOURED } from "@/lib/viewer/code-lines"

/** What is kept of a web page: its words and their structure. Pictures would be fetched from elsewhere. */
const WEB_TAGS = [
  "h1", "h2", "h3", "h4", "h5", "h6", "p", "ul", "ol", "li", "dl", "dt", "dd", "a", "strong", "b", "em", "i", "u",
  "code", "pre", "blockquote", "table", "thead", "tbody", "tr", "th", "td", "caption", "br", "hr", "sub", "sup",
  "div", "section", "article", "main", "span", "figure", "figcaption",
]

/** Takes the article out of a saved web page, leaving its scripts, styles and menus. */
function readWeb(bytes: Uint8Array): { html: string; empty: boolean } {
  const page = new DOMParser().parseFromString(readText(bytes), "text/html")
  // The same part of the page lessons are made from (`lib/client/extract-source.ts`).
  const root = page.querySelector("main, article, [role='main']") ?? page.body
  // A form stays, without its controls: some sites put the whole page in one.
  for (const part of root.querySelectorAll("script, style, noscript, template, nav, aside, svg, button, select, textarea")) part.remove()
  const clean = DOMPurify.sanitize(root.innerHTML, {
    ALLOWED_TAGS: WEB_TAGS,
    ALLOWED_ATTR: ["href", "colspan", "rowspan"],
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    RETURN_DOM: true,
  }) as HTMLElement
  for (const link of clean.querySelectorAll("a")) {
    const href = markdownHref(link.getAttribute("href") ?? "")
    if (!href) {
      link.removeAttribute("href")
      continue
    }
    link.setAttribute("href", href)
    link.setAttribute("target", "_blank")
    link.setAttribute("rel", "noopener noreferrer")
  }
  return { html: clean.innerHTML, empty: !clean.textContent?.trim() }
}

/** Shows a saved web page as an article. */
export function WebView({ url }: { url: string }) {
  const { value: page, error, retry } = useFile(url, readWeb)
  if (error) return <ViewerFailed message={error} onRetry={retry} />
  if (!page) return <ViewerLoading />
  if (page.empty)
    return <ViewerNote title="This page has no words in it" detail="Pictures and videos aren’t shown. You can still open it in another app." />
  return (
    <Words label="Web page" className="viewer-prose">
      <div className="chat-markdown viewer-web" dangerouslySetInnerHTML={{ __html: page.html }} />
    </Words>
  )
}

/** Shows subtitles, with the time each line is said at beside it. */
export function CaptionsView({ url, text }: { url: string; text: string }) {
  const read = useCallback((bytes: Uint8Array) => ({ lines: transcriptLines(readText(bytes)) }), [])
  const { value: captions, error, retry } = useFile(url, read)
  if (error) return <ViewerFailed message={error} onRetry={retry} />
  if (!captions) return <ViewerLoading />
  if (!captions.lines.length) return <PlainView text={text} />
  return (
    <Words label="Captions" className="viewer-prose">
      {captions.lines.map(({ start, text: said }, index) => (
        <p key={index} className="viewer-caption">
          <span data-quote-ignore="" data-find-skip="" className="viewer-beside">
            {formatTranscriptTime(start)}
          </span>
          <span>{said}</span>
        </p>
      ))}
    </Words>
  )
}

/**
 * Shows code, coloured and with its lines numbered.
 * @param url The route serving the file. Without one, `text` is all there is of it.
 */
export function CodeView({ url, text, filename }: { url?: string; text: string; filename: string }) {
  return url ? (
    <CodeFile url={url} filename={filename} />
  ) : (
    <CodeText code={text} filename={filename} />
  )
}

/** Fetches code, and shows it. */
function CodeFile({ url, filename }: { url: string; filename: string }) {
  const read = useCallback((bytes: Uint8Array) => ({ code: readText(bytes) }), [])
  const { value, error, retry } = useFile(url, read)
  if (error) return <ViewerFailed message={error} onRetry={retry} />
  if (!value) return <ViewerLoading />
  return <CodeText code={value.code} filename={filename} />
}

/** Draws code a line at a time. */
function CodeText({ code, filename }: { code: string; filename: string }) {
  const lines = useMemo(() => {
    const source = code.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n")
    if (source.length > MAX_COLOURED) return source
    return codeLines(highlightCode(source, CODE_LANGUAGES[extensionOf(filename)] ?? "plaintext").markup)
  }, [code, filename])
  return (
    <Words label="Code" className="viewer-code">
      {typeof lines === "string" ? (
        <pre className="break-words whitespace-pre-wrap">{lines}</pre>
      ) : (
        lines.map((markup, index) => (
          <div key={index} data-line="" className="viewer-line">
            <span data-quote-ignore="" data-find-skip="" className="viewer-beside">
              {index + 1}
            </span>
            <code>
              <CodeMarkup markup={markup} />
              {"\n"}
            </code>
          </div>
        ))
      )}
    </Words>
  )
}
