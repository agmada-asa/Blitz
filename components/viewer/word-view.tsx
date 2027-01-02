"use client"

/**
 * Shows a Word document (`.docx`) with its own formatting. `docx-preview` draws
 * it in the browser. Pages keep the document's look but wrap to the room there
 * is, so they can be read beside a chat and on a phone.
 *
 * The document is drawn inside a shadow root. `docx-preview` writes the
 * document's styles into a `<style>` element without escaping values taken
 * from the file (list numbering text, style names), so a crafted `.docx`
 * could otherwise restyle the whole app. In the shadow root those rules only
 * reach the document and, through `:host`, the element holding it. A `:host`
 * rule could still make that element `position: fixed` over the whole app,
 * so the element around it uses paint containment: fixed positioning is
 * then relative to it, and anything drawn outside it is clipped.
 */

import { useCallback, useLayoutEffect, useRef, useState } from "react"

import { TextStage, useTextPlace } from "@/components/viewer/text-stage"
import { useFile, ViewerError } from "@/components/viewer/use-file"
import { ViewerFailed, ViewerLoading } from "@/components/viewer/viewer-notes"
import { markdownHref } from "@/lib/markdown"

/** Largest Word file drawn in the browser. Matches the import limit for Word documents. */
const MAX_DOCX_BYTES = 20_000_000

/**
 * Styles inside the document's shadow root, where the app's stylesheet does not
 * reach. Pages stay paper-white in dark mode because the document sets its own
 * colours; `--brand` comes from the app. Highlights must be declared here too.
 */
const DOCUMENT_STYLES = `
section.docx {
  min-height: 0 !important;
  border: 0 !important;
  border-radius: var(--paper-radius, 0) !important;
  background: white !important;
  color: black !important;
  padding: var(--paper-padding, 1.5rem) !important;
}
section.docx + section.docx { margin-top: .875rem; }
img { max-width: 100%; }
::highlight(source-quote), ::highlight(found) {
  background-color: rgb(255 210 60 / .45);
}
`

/**
 * Word draws most bullets with private-use characters of the Symbol and
 * Wingdings fonts, which browsers show as empty boxes. These are the common
 * ones, mapped to the Unicode characters they look like.
 */
const SYMBOL_BULLETS: Record<string, string> = {
  "\uf0b7": "•",
  "\uf0a7": "▪",
  "\uf0d8": "➢",
  "\uf076": "❖",
  "\uf0fc": "✓",
  "\uf06f": "□",
  "\uf06e": "■",
}

/**
 * Makes the document's links safe to click inside the app.
 *
 * `docx-preview` copies a hyperlink's target into `href` unchanged, so a
 * document could carry a `javascript:` link that would run in Blitz when
 * clicked. Links inside the document (`#bookmark`) are kept; web and mail
 * links are kept only when `markdownHref` accepts them and open in a new tab;
 * anything else loses its `href` and stays as plain text.
 *
 * @param body The container `docx-preview` rendered into.
 */
function secureLinks(body: HTMLElement): void {
  for (const link of Array.from(body.querySelectorAll("a[href]"))) {
    const value = link.getAttribute("href") ?? ""
    if (/^#[^\s]*$/.test(value)) continue
    const href = markdownHref(value)
    if (!href) {
      link.removeAttribute("href")
      continue
    }
    link.setAttribute("href", href)
    link.setAttribute("target", "_blank")
    link.setAttribute("rel", "noopener noreferrer")
  }
}

/**
 * Follows a click on a link to a bookmark inside the document.
 *
 * Bookmarks live in the shadow root, where the browser's own `#id`
 * navigation cannot find them, so the click scrolls to the bookmark instead
 * of changing the app's URL. Other clicks are left alone.
 *
 * @param shadow The shadow root holding the drawn document.
 * @param event The click inside the document.
 */
function followBookmark(shadow: ShadowRoot, event: MouseEvent): void {
  const link =
    event.target instanceof Element
      ? event.target.closest<HTMLAnchorElement>('a[href^="#"]')
      : null
  if (!link) return
  event.preventDefault()
  // `docx-preview` writes the bookmark name unencoded into both `href` and `id`.
  const id = link.getAttribute("href")?.slice(1)
  if (id) shadow.getElementById(id)?.scrollIntoView({ block: "start" })
}

/** Replaces Symbol and Wingdings bullets in the rendered list styles. */
function fixSymbolBullets(styles: HTMLElement): void {
  for (const style of Array.from(styles.querySelectorAll("style"))) {
    const text = style.textContent ?? ""
    const fixed = text.replace(/[\ue000-\uf8ff]/g, (character) => SYMBOL_BULLETS[character] ?? character)
    if (fixed !== text) style.textContent = fixed
  }
}

/** A drawn document, which still has to be put on the page. */
type WordDocument = { styles: HTMLElement; body: HTMLElement }

/** Draws a document into elements of its own. */
async function readWord(bytes: Uint8Array): Promise<WordDocument> {
  if (bytes.byteLength > MAX_DOCX_BYTES) throw new ViewerError("This document is too large to show here.")
  const styles = document.createElement("div")
  const body = document.createElement("div")
  const docx = await import("docx-preview")
  await docx.renderAsync(bytes, body, styles, {
    className: "docx",
    inWrapper: false,
    ignoreWidth: true,
    ignoreHeight: true,
    breakPages: true,
    renderHeaders: false,
    renderFooters: false,
    renderComments: false,
    renderChanges: false,
    // Embedded HTML chunks are drawn in an unsandboxed same-origin
    // iframe, where their scripts would run in the app. Leave them out.
    renderAltChunks: false,
    useBase64URL: true,
  })
  secureLinks(body)
  fixSymbolBullets(styles)
  return { styles, body }
}

/**
 * Renders a Word document.
 * @param url The route serving the `.docx`.
 */
export function WordView({ url }: { url: string }) {
  const { value: word, error, retry } = useFile(url, readWord)
  if (error) return <ViewerFailed message={error} onRetry={retry} />
  if (!word) return <ViewerLoading />
  return <WordPages word={word} />
}

/** Puts a drawn document on the page, inside its shadow root. */
function WordPages({ word }: { word: WordDocument }) {
  const hostRef = useRef<HTMLDivElement>(null)
  const [placed, setPlaced] = useState(false)
  useLayoutEffect(() => {
    const host = hostRef.current
    if (!host) return
    const shadow = host.shadowRoot ?? host.attachShadow({ mode: "open" })
    const sheet = document.createElement("style")
    sheet.textContent = DOCUMENT_STYLES
    shadow.replaceChildren(sheet, word.styles, word.body)
    const onClick = (event: MouseEvent) => followBookmark(shadow, event)
    word.body.addEventListener("click", onClick)
    setPlaced(true)
    return () => word.body.removeEventListener("click", onClick)
  }, [word])
  const read = useCallback(() => word.body, [word])
  useTextPlace(read, placed)
  return (
    <TextStage label="Document" className="viewer-word">
      {/* Paint containment keeps the document's `:host` styles inside it. */}
      <div className="[contain:paint]">
        <div ref={hostRef} />
      </div>
    </TextStage>
  )
}
