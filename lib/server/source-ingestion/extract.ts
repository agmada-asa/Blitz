/** Extracts bounded text from downloaded or project-local PDF, HTML, Markdown, text, PPTX, and Word (DOCX) sources. */

import { createReadStream } from "node:fs"
import { open, readFile } from "node:fs/promises"
import { pathToFileURL } from "node:url"
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs"
import { unzipSync } from "fflate"
import { SourceIngestionError } from "./errors.ts"
import { pdfPageReadingOrder } from "./pdf-reading-order.ts"
import { isSubtitleTranscript, subtitleToTranscript } from "../../transcript.ts"

/** Maximum downloaded bytes accepted by the research extraction boundary. */
export const MAX_DOWNLOADED_SOURCE_BYTES = 5_000_000
/** Maximum extracted text accepted before the importer splits it into parts. */
export const MAX_DOWNLOADED_TEXT_LENGTH = 2_000_000
/** Maximum PDF pages inspected by one extraction request. */
export const MAX_PDF_PAGES = 500
/** Maximum uncompressed slide XML retained while reading one PPTX archive. */
export const MAX_PPTX_XML_BYTES = 20_000_000
/** Maximum uncompressed size accepted for one PPTX slide XML entry. */
export const MAX_PPTX_SLIDE_BYTES = 1_000_000
/** Maximum local PPTX bytes read into memory by the ZIP parser. */
export const MAX_LOCAL_PPTX_BYTES = 20_000_000
/** Maximum uncompressed size of a Word document's main `word/document.xml` part. */
export const MAX_DOCX_XML_BYTES = 30_000_000
/** Maximum local Word document bytes read into memory by the ZIP parser. */
export const MAX_LOCAL_DOCX_BYTES = 20_000_000
/**
 * Maximum pages read when a chat attachment is too long for source import.
 * Covers long textbooks while still bounding one upload's extraction work.
 */
export const MAX_ATTACHMENT_PDF_PAGES = 3_000
/** Maximum characters kept from one long chat attachment PDF (about 20 MB). */
export const MAX_ATTACHMENT_PDF_TEXT_LENGTH = 20_000_000

/** Page and character bounds applied while reading one PDF. */
export interface PdfTextLimits {
  /** Documents with more pages are rejected before any page is read. */
  readonly maxPages: number
  /** Extraction stops with an error once page-marked text exceeds this length. */
  readonly maxCharacters: number
}

/** Download payload accepted by the bounded server extractor. */
export interface DownloadedSourceInput {
  /** Bounded bytes returned by the public-source fetch boundary. */
  readonly bytes: Uint8Array
  /** Response media type, optionally including parameters. */
  readonly contentType: string | null
  /** Validated final URL used to derive a stable filename. */
  readonly url: string
}

/** Extracted source payload ready for the research import mutation. */
export interface ExtractedDownloadedSource {
  /** User-visible filename derived from the final URL. */
  readonly filename: string
  /** Persistence-compatible source kind. */
  readonly kind: "pdf" | "markdown" | "text"
  /** Bounded readable text, with PDF page markers retained. */
  readonly extractedText: string
}

/** Project-local original file accepted by the file-backed extraction path. */
export interface StoredSourceInput {
  /** Validated absolute path resolved through the project filesystem boundary. */
  readonly path: string
  /** Original user-visible filename without the storage hash prefix. */
  readonly filename: string
  /** Media type reported when the original upload was stored. */
  readonly contentType: string | null
  /** Stored byte count used to keep in-memory parsers within their own bounds. */
  readonly sizeBytes: number
}

/** Returns the URL path's final segment as a safe bounded filename. */
function filenameForUrl(
  url: string,
  extension: ".pdf" | ".md" | ".txt" | ".pptx" | ".docx"
) {
  let candidate = ""
  try {
    const pathname = new URL(url).pathname
    candidate = decodeURIComponent(pathname.split("/").pop() ?? "")
  } catch {
    // The fetch boundary already validates URLs; use the bounded fallback if a caller violates it.
  }
  candidate = candidate.trim().replace(/[\u0000-\u001f\u007f]/g, "")
  if (!candidate || candidate === "." || candidate === "..")
    candidate = `research-source${extension}`
  else if (!candidate.includes(".")) candidate = `${candidate}${extension}`
  if (candidate.length > 255) candidate = candidate.slice(0, 255)
  return candidate
}

/**
 * Largest text read from a stored original. Whole textbooks fit; their full
 * text is searchable through source chunks while the source row keeps an
 * excerpt.
 */
export const MAX_STORED_TEXT_LENGTH = 20_000_000

/**
 * Ensures extracted text is non-empty and within a length bound.
 * @param maxLength Downloads use {@link MAX_DOWNLOADED_TEXT_LENGTH}; stored originals use {@link MAX_STORED_TEXT_LENGTH}.
 */
function boundExtractedText(
  text: string,
  format: string,
  maxLength = MAX_DOWNLOADED_TEXT_LENGTH
): string {
  const normalized = text.replace(/\r\n?/g, "\n").trim()
  if (!normalized) {
    throw new SourceIngestionError(
      "invalid-input",
      format === "pdf"
        ? "The PDF contains no extractable text; it may be a scanned document and needs OCR."
        : "The downloaded source contains no readable text",
      { format }
    )
  }
  if (normalized.length > maxLength) {
    throw new SourceIngestionError(
      "input-too-large",
      "The source contains more text than the import limit",
      {
        format,
        characterCount: normalized.length,
        maxCharacters: maxLength,
      }
    )
  }
  return normalized
}

/** Converts a small set of HTML entities without pretending to fully parse HTML. */
function decodeHtmlEntities(value: string): string {
  return value.replace(
    /&(#x?[0-9a-f]+|nbsp|amp|lt|gt|quot|apos);/gi,
    (entity, value: string) => {
      const lower = value.toLowerCase()
      if (lower === "nbsp") return " "
      if (lower === "amp") return "&"
      if (lower === "lt") return "<"
      if (lower === "gt") return ">"
      if (lower === "quot") return '"'
      if (lower === "apos") return "'"
      const code = lower.startsWith("#x")
        ? Number.parseInt(lower.slice(2), 16)
        : Number.parseInt(lower.slice(1), 10)
      return Number.isSafeInteger(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : entity
    }
  )
}

/** Extracts visible text from a known PresentationML slide XML shape. */
function extractSlideXmlText(xml: string): string {
  return [...xml.matchAll(/<a:t\b[^>]*>([\s\S]*?)<\/a:t\s*>/gi)]
    .map((match) =>
      decodeHtmlEntities(match[1] ?? "")
        .replace(/<[^>]+>/g, "")
        .replace(/\s+/g, " ")
        .trim()
    )
    .filter(Boolean)
    .join(" ")
}

/** Extracts bounded slide text from a PPTX archive without browser APIs. */
function extractPptxText(bytes: Uint8Array): string {
  let uncompressedXmlBytes = 0
  let archive: Record<string, Uint8Array>
  try {
    archive = unzipSync(bytes, {
      filter: (entry) => {
        if (!/^ppt\/slides\/slide\d+\.xml$/i.test(entry.name)) return false
        if (!Number.isSafeInteger(entry.originalSize) || entry.originalSize < 0)
          throw new SourceIngestionError(
            "input-too-large",
            "The presentation contains an invalid slide size"
          )
        if (entry.originalSize > MAX_PPTX_SLIDE_BYTES)
          throw new SourceIngestionError(
            "input-too-large",
            "The presentation contains a slide that is too large",
            { maxSlideBytes: MAX_PPTX_SLIDE_BYTES }
          )
        uncompressedXmlBytes += entry.originalSize
        if (uncompressedXmlBytes > MAX_PPTX_XML_BYTES)
          throw new SourceIngestionError(
            "input-too-large",
            "The presentation contains more slide data than the import limit",
            { maxBytes: MAX_PPTX_XML_BYTES }
          )
        return true
      },
    })
  } catch (error) {
    if (error instanceof SourceIngestionError) throw error
    throw new SourceIngestionError(
      "invalid-input",
      "The PowerPoint file could not be read. It may be malformed.",
      { format: "pptx" }
    )
  }

  const slideNames = Object.keys(archive)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
    .sort((left, right) => {
      const leftNumber = Number(left.match(/slide(\d+)\.xml$/i)?.[1] ?? 0)
      const rightNumber = Number(right.match(/slide(\d+)\.xml$/i)?.[1] ?? 0)
      return leftNumber - rightNumber
    })
  let readableSlideFound = false
  const slides = slideNames
    .map((name) => {
      const slideNumber = Number(name.match(/slide(\d+)\.xml$/i)?.[1] ?? 0)
      const text = extractSlideXmlText(new TextDecoder().decode(archive[name]))
      if (!text) return ""
      readableSlideFound = true
      return `[Slide ${slideNumber}]\n${text}`
    })
    .filter(Boolean)
  if (!readableSlideFound)
    throw new SourceIngestionError(
      "invalid-input",
      "The presentation contains no readable text",
      { format: "pptx" }
    )
  return slides.join("\n\n")
}

/**
 * Returns the Markdown heading level of a Word paragraph, or 0 for body text.
 *
 * Word marks headings with a paragraph style (`Heading1`, `Title`; localized
 * copies keep the number) or, in documents from other editors, an outline
 * level, which is zero-based.
 */
function docxHeadingLevel(properties: string): number {
  const style = /<w:pStyle\b[^>]*\bw:val="([^"]*)"/.exec(properties)?.[1] ?? ""
  if (/^title$/i.test(style)) return 1
  const styled = /heading\s*([1-9])$/i.exec(style)?.[1]
  const outline = /<w:outlineLvl\b[^>]*\bw:val="(\d)"/.exec(properties)?.[1]
  const level = styled
    ? Number(styled)
    : outline !== undefined
      ? Number(outline) + 1
      : 0
  return Math.min(level, 6)
}

/**
 * Converts one `<w:p>` paragraph to a Markdown line: headings keep their
 * level, list items become `- ` bullets, and tabs and line breaks survive.
 */
function docxParagraphText(paragraph: string): string {
  const properties = /<w:pPr\b[\s\S]*?<\/w:pPr\s*>/.exec(paragraph)?.[0] ?? ""
  // Tab stops in the paragraph properties are layout, not text.
  const runs = paragraph.replace(properties, "")
  const text = [
    ...runs.matchAll(
      /<w:t\b[^>]*>([\s\S]*?)<\/w:t\s*>|<w:(tab|br|cr)\b[^>]*\/>/g
    ),
  ]
    .map((match) =>
      match[2] === "tab"
        ? "\t"
        : match[2]
          ? "\n"
          : decodeHtmlEntities(match[1] ?? "")
    )
    .join("")
    .replace(/[ \t]+\n/g, "\n")
    .trim()
  if (!text) return ""
  const level = docxHeadingLevel(properties)
  if (level) return `${"#".repeat(level)} ${text.replace(/\s+/g, " ")}`
  return /<w:numPr\b/.test(properties) ? `- ${text}` : text
}

/**
 * Extracts a Word document's body as Markdown without browser APIs.
 *
 * Only `word/document.xml` is read, with a bounded uncompressed size.
 * Headings become Markdown headings so citations are labelled by section;
 * Word has no fixed pages, so no page markers are invented.
 *
 * @throws SourceIngestionError when the archive is malformed, too large, or has no text.
 */
function extractDocxText(bytes: Uint8Array): string {
  let archive: Record<string, Uint8Array>
  try {
    archive = unzipSync(bytes, {
      filter: (entry) => {
        if (entry.name !== "word/document.xml") return false
        if (
          !Number.isSafeInteger(entry.originalSize) ||
          entry.originalSize < 0 ||
          entry.originalSize > MAX_DOCX_XML_BYTES
        )
          throw new SourceIngestionError(
            "input-too-large",
            "The Word document contains more text than the import limit",
            { maxBytes: MAX_DOCX_XML_BYTES }
          )
        return true
      },
    })
  } catch (error) {
    if (error instanceof SourceIngestionError) throw error
    throw new SourceIngestionError(
      "invalid-input",
      "The Word document could not be read. It may be malformed.",
      { format: "docx" }
    )
  }
  const document = archive["word/document.xml"]
  if (!document)
    throw new SourceIngestionError(
      "invalid-input",
      "The Word document could not be read. It may be malformed.",
      { format: "docx" }
    )
  const xml = new TextDecoder().decode(document)
  const paragraphs = [
    ...xml.matchAll(/<w:p\b[^>]*?(?:\/>|>([\s\S]*?)<\/w:p\s*>)/g),
  ]
    .map((match) => docxParagraphText(match[1] ?? ""))
    .filter(Boolean)
  if (!paragraphs.length)
    throw new SourceIngestionError(
      "invalid-input",
      "The Word document contains no readable text",
      { format: "docx" }
    )
  return paragraphs.join("\n\n")
}

/**
 * Extracts readable text from a main/article region or the whole HTML document.
 * Headings become Markdown headings, so citations are labelled by section.
 */
function extractHtmlText(raw: string): string {
  const region =
    raw.match(/<main\b[^>]*>([\s\S]*?)<\/main\s*>/i)?.[1] ??
    raw.match(/<article\b[^>]*>([\s\S]*?)<\/article\s*>/i)?.[1] ??
    raw
  return decodeHtmlEntities(
    region
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, " ")
      .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, " ")
      .replace(
        /<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1\s*>/gi,
        (_match, level: string, inner: string) => {
          const heading = inner
            .replace(/<[^>]+>/g, " ")
            .replace(/\s+/g, " ")
            .trim()
          return heading ? `\n${"#".repeat(Number(level))} ${heading}\n` : "\n"
        }
      )
      .replace(
        /<\/?(?:p|div|section|article|main|h[1-6]|li|br|tr)\b[^>]*>/gi,
        "\n"
      )
      .replace(/<[^>]+>/g, " ")
      .replace(/[ \t]+/g, " ")
      .replace(/\n\s+/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
  )
}

/** Extracts text from every PDF page while retaining bounded page attribution. */
async function extractPdfText(
  source: { bytes: Uint8Array } | { path: string },
  limits: PdfTextLimits = {
    maxPages: MAX_PDF_PAGES,
    maxCharacters: MAX_DOWNLOADED_TEXT_LENGTH,
  }
): Promise<string> {
  const pdfOptions = (
    "bytes" in source
      ? {
          data: source.bytes,
          disableAutoFetch: true,
          disableRange: true,
          disableStream: true,
        }
      : {
          url: pathToFileURL(source.path),
          // Range reads keep large local PDFs out of the server's heap.
          disableAutoFetch: true,
          disableStream: true,
        }
  ) as Parameters<typeof getDocument>[0] & { isEvalSupported?: boolean }
  Object.assign(pdfOptions, {
    isEvalSupported: false,
    stopAtErrors: true,
    useSystemFonts: true,
  })
  const loadingTask = getDocument(pdfOptions)
  try {
    const document = await loadingTask.promise
    if (document.numPages > limits.maxPages) {
      throw new SourceIngestionError(
        "input-too-large",
        "The PDF has more pages than the import limit",
        { pageCount: document.numPages, maxPages: limits.maxPages }
      )
    }
    const pages: string[] = []
    let readablePageFound = false
    let extractedCharacterCount = 0
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      const page = await document.getPage(pageNumber)
      try {
        const content = await page.getTextContent({
          includeMarkedContent: false,
        })
        const pageText = pdfPageReadingOrder(
          content.items.filter((item) => "str" in item),
          page.view[2] - page.view[0]
        )
        if (pageText) readablePageFound = true
        const pageOutput = `[Page ${pageNumber}]${pageText ? `\n${pageText}` : ""}`
        const separatorLength = pages.length ? 2 : 0
        if (
          extractedCharacterCount + separatorLength + pageOutput.length >
          limits.maxCharacters
        )
          throw new SourceIngestionError(
            "input-too-large",
            "The downloaded source contains more text than the import limit",
            {
              format: "pdf",
              maxCharacters: limits.maxCharacters,
            }
          )
        extractedCharacterCount += separatorLength + pageOutput.length
        pages.push(pageOutput)
      } finally {
        page.cleanup()
      }
    }
    if (!readablePageFound) {
      throw new SourceIngestionError(
        "invalid-input",
        "The PDF contains no extractable text; it may be a scanned document and needs OCR.",
        { format: "pdf" }
      )
    }
    return pages.join("\n\n")
  } finally {
    await loadingTask.destroy().catch(() => undefined)
  }
}

/** Reads enough local bytes to identify a stored source without loading its body. */
async function readStoredSourceHeader(path: string): Promise<Uint8Array> {
  const handle = await open(path, "r")
  try {
    const bytes = new Uint8Array(16)
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0)
    return bytes.slice(0, bytesRead)
  } finally {
    await handle.close()
  }
}

/** Reads bounded UTF-8 text from disk and stops once the import limit is crossed. */
async function readStoredText(path: string): Promise<string> {
  const chunks: string[] = []
  let characterCount = 0
  const stream = createReadStream(path, { encoding: "utf8" })
  for await (const chunk of stream) {
    characterCount += chunk.length
    if (characterCount > MAX_DOWNLOADED_TEXT_LENGTH) {
      stream.destroy()
      throw new SourceIngestionError(
        "input-too-large",
        "The stored source contains more text than the import limit",
        { maxCharacters: MAX_DOWNLOADED_TEXT_LENGTH }
      )
    }
    chunks.push(chunk)
  }
  return chunks.join("")
}

/** Extracts a project-local original while keeping large PDF bytes on disk. */
export async function extractStoredSource(
  input: StoredSourceInput
): Promise<ExtractedDownloadedSource> {
  if (
    !input ||
    typeof input.path !== "string" ||
    !input.path ||
    !Number.isSafeInteger(input.sizeBytes) ||
    input.sizeBytes < 1
  )
    throw new SourceIngestionError(
      "invalid-input",
      "Stored source metadata is required"
    )
  const url = `https://local.invalid/${encodeURIComponent(input.filename)}`
  const header = await readStoredSourceHeader(input.path)
  const format = detectFormat(header, input.contentType, url)
  let extractedText: string
  if (format === "pdf") {
    try {
      // Stored originals may be whole textbooks, so they use the long-PDF bounds.
      extractedText = await extractPdfText(
        { path: input.path },
        {
          maxPages: MAX_ATTACHMENT_PDF_PAGES,
          maxCharacters: MAX_STORED_TEXT_LENGTH,
        }
      )
    } catch (error) {
      if (error instanceof SourceIngestionError) throw error
      throw new SourceIngestionError(
        "invalid-input",
        "The PDF could not be read. It may be encrypted or malformed.",
        { format: "pdf" }
      )
    }
  } else if (format === "pptx") {
    if (input.sizeBytes > MAX_LOCAL_PPTX_BYTES)
      throw new SourceIngestionError(
        "input-too-large",
        "The PowerPoint file exceeds the 20 MB extraction limit",
        { maxBytes: MAX_LOCAL_PPTX_BYTES }
      )
    extractedText = extractPptxText(new Uint8Array(await readFile(input.path)))
  } else if (format === "docx") {
    if (input.sizeBytes > MAX_LOCAL_DOCX_BYTES)
      throw new SourceIngestionError(
        "input-too-large",
        "The Word document exceeds the 20 MB extraction limit",
        { maxBytes: MAX_LOCAL_DOCX_BYTES }
      )
    extractedText = extractDocxText(new Uint8Array(await readFile(input.path)))
  } else {
    const raw = await readStoredText(input.path)
    extractedText =
      format === "html"
        ? extractHtmlText(raw)
        : isSubtitleTranscript(input.filename, raw)
          ? subtitleToTranscript(raw)
          : raw
  }
  return {
    filename: filenameForUrl(url, extensionForFormat(format)),
    kind: kindForFormat(format),
    extractedText: boundExtractedText(extractedText, format, MAX_STORED_TEXT_LENGTH),
  }
}

/**
 * Reads a long local PDF with chat attachment bounds instead of import bounds.
 *
 * Source import caps PDFs at {@link MAX_PDF_PAGES} pages so passages stay
 * searchable and affordable. A chat attachment only needs the text available
 * to the agent's file tools, so whole textbooks are read here.
 *
 * @param path - Absolute path to a stored PDF.
 * @returns Page-marked text, using the same `[Page N]` markers as import.
 * @throws SourceIngestionError when the PDF is unreadable, has no text layer,
 *   or exceeds {@link MAX_ATTACHMENT_PDF_PAGES} or
 *   {@link MAX_ATTACHMENT_PDF_TEXT_LENGTH}.
 */
export async function extractLongPdfText(path: string): Promise<string> {
  try {
    return await extractPdfText(
      { path },
      {
        maxPages: MAX_ATTACHMENT_PDF_PAGES,
        maxCharacters: MAX_ATTACHMENT_PDF_TEXT_LENGTH,
      }
    )
  } catch (error) {
    if (error instanceof SourceIngestionError) throw error
    throw new SourceIngestionError(
      "invalid-input",
      "The PDF could not be read. It may be encrypted or malformed.",
      { format: "pdf" }
    )
  }
}

/** A readable format recognised by {@link detectFormat}. */
type SourceFormat = "pdf" | "markdown" | "html" | "text" | "pptx" | "docx"

/** Returns the fallback filename extension for a format when the URL has none. */
function extensionForFormat(
  format: SourceFormat
): ".pdf" | ".md" | ".txt" | ".pptx" | ".docx" {
  if (format === "pdf") return ".pdf"
  if (format === "pptx") return ".pptx"
  if (format === "docx") return ".docx"
  return format === "markdown" ? ".md" : ".txt"
}

/** Returns the persisted source kind; Word documents are extracted as Markdown. */
function kindForFormat(format: SourceFormat): ExtractedDownloadedSource["kind"] {
  if (format === "pdf") return "pdf"
  return format === "markdown" || format === "docx" ? "markdown" : "text"
}

/** Selects a supported format from the response type, URL suffix, or PDF signature. */
function detectFormat(
  bytes: Uint8Array,
  contentType: string | null,
  url: string
): SourceFormat {
  const mediaType = contentType?.split(";", 1)[0].trim().toLowerCase() ?? ""
  const pathname = (() => {
    try {
      return new URL(url).pathname.toLowerCase()
    } catch {
      return ""
    }
  })()
  if (mediaType === "application/pdf" || pathname.endsWith(".pdf")) return "pdf"
  if (
    mediaType === "text/markdown" ||
    mediaType === "text/x-markdown" ||
    pathname.endsWith(".md") ||
    pathname.endsWith(".markdown")
  )
    return "markdown"
  if (
    mediaType ===
      "application/vnd.openxmlformats-officedocument.presentationml.presentation" ||
    pathname.endsWith(".pptx")
  )
    return "pptx"
  if (
    mediaType ===
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
    pathname.endsWith(".docx")
  )
    return "docx"
  if (
    mediaType === "text/html" ||
    mediaType === "application/xhtml+xml" ||
    pathname.endsWith(".html") ||
    pathname.endsWith(".htm")
  )
    return "html"
  if (
    bytes.length >= 5 &&
    new TextDecoder().decode(bytes.slice(0, 5)) === "%PDF-"
  )
    return "pdf"
  if (
    mediaType === "text/plain" ||
    mediaType === "text/csv" ||
    mediaType === "application/json" ||
    // Browsers call a .vtt file `text/vtt`, so subtitles are known by their name.
    /\.(txt|vtt|srt|csv|json|xml|ya?ml|toml|py|tsx?|jsx?|css|scss|sql|sh|bash|zsh|rs|go|c|cpp|h|java|kt|rb|php)$/i.test(
      pathname
    ) ||
    !mediaType
  )
    return "text"
  throw new SourceIngestionError(
    "invalid-input",
    "This downloaded source format is not supported for import",
    { contentType: mediaType || "unknown" }
  )
}

/** Extracts an approved downloaded source with bounded parsing and actionable failures. */
export async function extractDownloadedSource(
  input: DownloadedSourceInput
): Promise<ExtractedDownloadedSource> {
  if (!input || !(input.bytes instanceof Uint8Array))
    throw new SourceIngestionError(
      "invalid-input",
      "Downloaded source bytes are required"
    )
  if (input.bytes.byteLength > MAX_DOWNLOADED_SOURCE_BYTES) {
    throw new SourceIngestionError(
      "input-too-large",
      "Downloaded source exceeds the import byte limit",
      {
        byteCount: input.bytes.byteLength,
        maxBytes: MAX_DOWNLOADED_SOURCE_BYTES,
      }
    )
  }
  if (!input.bytes.byteLength)
    throw new SourceIngestionError(
      "invalid-input",
      "Downloaded source is empty"
    )

  const format = detectFormat(input.bytes, input.contentType, input.url)
  const filename = filenameForUrl(input.url, extensionForFormat(format))
  let extractedText: string
  if (format === "pdf") {
    try {
      extractedText = await extractPdfText({ bytes: input.bytes })
    } catch (error) {
      if (error instanceof SourceIngestionError) throw error
      throw new SourceIngestionError(
        "invalid-input",
        "The PDF could not be read. It may be encrypted or malformed.",
        { format: "pdf" }
      )
    }
  } else if (format === "pptx") {
    extractedText = extractPptxText(input.bytes)
  } else if (format === "docx") {
    extractedText = extractDocxText(input.bytes)
  } else {
    const raw = new TextDecoder().decode(input.bytes)
    extractedText =
      format === "html"
        ? extractHtmlText(raw)
        : isSubtitleTranscript(filename, raw)
          ? subtitleToTranscript(raw)
          : raw
  }

  return {
    filename,
    kind: kindForFormat(format),
    extractedText: boundExtractedText(extractedText, format),
  }
}
