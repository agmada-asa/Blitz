"use client"

/** Renders shared web Markdown with safe links, highlighted code, formulas, diagrams, and interactive blocks. */
import { memo, type ReactNode, useState } from "react"
import type { Token, Tokens } from "marked"
import { QuoteUpIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  markdownHref,
  markdownImageSrc,
  markdownText,
  parseInlineMarkdown,
  parseMarkdown,
  splitMath,
} from "@/lib/markdown"
import { findLinkedAnnotation, type LinkedAnnotation } from "@/lib/annotation-links"
import { sameValue } from "@/lib/same-value"
import { cn } from "@/lib/utils"
import {
  citationLinkKind,
  resolveCitation,
  type CitationLink,
} from "@/lib/citations"
import {
  isClosedCodeFence,
  isInteractiveBlockLanguage,
  parseInteractiveBlock,
  type InteractiveBlockLanguage,
} from "@/lib/interactive-blocks"
import { Button } from "@/components/ui/button"
import {
  GraphBlockView,
  InteractiveBlockPlaceholder,
  InteractiveBlockView,
  useInteractiveBlocks,
  type MarkdownRenderer,
} from "@/components/ui/interactive-blocks"
import { CodeBlock, CopyTableButton, HighlightedCode } from "@/components/ui/markdown-code"
import { MarkdownMath } from "@/components/ui/markdown-math"
import { MarkdownMermaid } from "@/components/ui/markdown-mermaid"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"

/** User annotation shape resolved by Markdown hyperlinks. */
export type ChatAnnotation = LinkedAnnotation

/** Optional server-validated source links and annotations supported by this Markdown instance. */
type CitationOptions = {
  citations?: readonly CitationLink[]
  /**
   * Whether the reply's passages come from more than one file, so a link that
   * only says "Page 8" is given its file's name. Pass it when `citations` holds
   * only the linked ones; left out, it is worked out from `citations`.
   */
  citationsSpanFiles?: boolean
  onCitation?: (citation: CitationLink) => void
  /**
   * What `annotation:` links can open, from `linkableAnnotations`: the set the reply answered
   * first, since a link by number takes the first match.
   */
  annotations?: readonly ChatAnnotation[]
  /**
   * What the text mentions with `@`, and how one is drawn from its text. Code is left alone, and
   * inside a link it is plain text. Pass the same object each time, since a new one draws everything again.
   */
  mentions?: { named: readonly { label: string }[]; draw: (text: string) => ReactNode }
}

/** Options accepted by `Markdown`. */
type MarkdownOptions = CitationOptions & {
  /**
   * True while the text is still streaming, so unfinished interactive blocks show a placeholder
   * instead of raw code. Defaults to `streaming` from `InteractiveBlocksProvider`, then false.
   */
  streaming?: boolean
  /** Puts every word in an element of its own for as long as `playSection` is bringing them in. */
  arriving?: boolean
}

/** Props of `Markdown`. */
type MarkdownProps = MarkdownOptions & {
  text: string
  /**
   * Whether diagrams and pages laid out for it may be wider than the text, where the `wide-room` it is
   * in has space beside the column. For a lesson and a chat's replies, whose text is a centred column.
   */
  wide?: boolean
}

/** Resolved options threaded through block rendering. */
type RenderOptions = CitationOptions & {
  streaming: boolean
  /** False inside interactive blocks, so nested interactive fences render as plain code. */
  interactive: boolean
  /** Whether diagrams and graphs are drawn as a printed page would have them, with no source to open; see `examMarkdownRenderer`. */
  stillFigures?: boolean
  /** Whether each word fades in as it is first drawn, for the part of a reply being written. */
  fading?: boolean
  /** Whether it is drawn inside a button, a label or a heading, which can't hold blocks or stops for the keyboard. */
  within?: boolean
  /** Whether links and citations are only their words, inside something that is itself pressed. */
  linksAsText?: boolean
}

/** Renders a model hyperlink referencing a user annotation, opening a read-only text display bubble. */
function AnnotationLink({
  annotation,
  children,
}: {
  annotation: ChatAnnotation
  children: ReactNode
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 align-baseline text-xs font-medium text-brand bg-brand/10 hover:bg-brand/20 underline decoration-brand/40 underline-offset-2 transition-colors cursor-pointer"
          data-quotable
          aria-label={`Annotation ${annotation.number ?? ""}: ${annotation.note.slice(0, 40)}`}
        >
          <HugeiconsIcon icon={QuoteUpIcon} size={12} className="shrink-0" />
          <span>{children}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="center"
        sideOffset={6}
        className="w-72 sm:w-80 rounded-xl border border-border bg-card p-3 shadow-lg text-xs"
      >
        <div className="flex items-center justify-between pb-1.5 border-b border-border/60">
          <div className="flex items-center gap-1.5 font-semibold text-foreground">
            <span className="flex size-4.5 items-center justify-center rounded-full bg-brand text-[10px] font-bold text-brand-foreground">
              {annotation.number ?? 1}
            </span>
            <span>Annotation {annotation.number ?? ""}</span>
          </div>
          <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
            Read only
          </span>
        </div>
        {annotation.selectedText ? (
          <blockquote className="mt-2.5 max-h-24 overflow-y-auto rounded bg-muted/40 p-2 text-muted-foreground italic border-l-2 border-brand/60 text-[11px] leading-relaxed">
            &ldquo;<QuotedPassage text={annotation.selectedText} />&rdquo;
          </blockquote>
        ) : null}
        <div className="mt-2 text-foreground leading-relaxed whitespace-pre-wrap">
          {annotation.note}
        </div>
      </PopoverContent>
    </Popover>
  )
}

/**
 * Draws words of a sentence that open the source they rest on. They stay plain
 * text that can be pressed, so they wrap with their line and can be selected,
 * quoted and read aloud: a browser lays a `button` out as one block, and no
 * selection can start inside anything the keyboard can reach. The keyboard and
 * screen readers get a hidden button after them instead.
 * @param props.place The source and the place in it, shown on hover.
 * @param props.onOpen Opens the source.
 */
function CitedWords({ place, onOpen, children }: { place: string; onOpen: () => void; children: ReactNode }) {
  return (
    <span className="relative rounded-sm has-focus-visible:ring-3 has-focus-visible:ring-ring/50">
      <span
        title={place}
        className="cursor-pointer text-brand underline decoration-brand/40 underline-offset-4"
        onClick={() => {
          // Letting go after selecting some of the words is a click too.
          if (window.getSelection()?.isCollapsed !== false) onOpen()
        }}
      >
        {children}
      </span>
      <button type="button" className="sr-only" aria-label={`Open ${place}`} onClick={onOpen} />
    </span>
  )
}

/** Puts each word in an element of its own, so the ones added next are the ones that fade in. */
function fadingWords(text: string): ReactNode {
  return text.split(/(\s+)/).map((part, index) =>
    part.trim() ? (
      <span key={index} className="word-in">
        {part}
      </span>
    ) : (
      part
    )
  )
}

/** Renders inline formatting and disables unsupported or unsafe links and images. */
function inline(
  tokens: Token[],
  options: CitationOptions & Pick<RenderOptions, "fading" | "within" | "linksAsText">
): ReactNode {
  return tokens.map((token, key) => {
    const children =
      "tokens" in token && token.tokens
        ? inline(
            token.tokens ?? [],
            // A mention is a link, which can't go inside another.
            token.type === "link" ? { ...options, mentions: undefined } : options
          )
        : markdownText("text" in token ? token.text : token.raw)
    switch (token.type) {
      case "math":
        return (
          <MarkdownMath
            key={key}
            text={token.text}
            display={token.display}
            inline
            within={options.within}
          />
        )
      case "strong":
        return <strong key={key}>{children}</strong>
      case "em":
        return <em key={key}>{children}</em>
      case "del":
        return <del key={key}>{children}</del>
      case "codespan":
        return (
          <code key={key} className={options.fading ? "word-in" : undefined}>
            {token.text}
          </code>
        )
      case "br":
        return <br key={key} />
      case "checkbox":
        // The list item draws its own box.
        return null
      case "image": {
        const src = markdownImageSrc(token.href)
        return src ? (
          <img
            key={key}
            src={src}
            alt={markdownText(token.text)}
            title={token.title ? markdownText(token.title) : undefined}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            className="max-w-full rounded-md"
          />
        ) : (
          <span key={key}>{children}</span>
        )
      }
      case "link": {
        const annotationMatch = /^annotation:(.+)$/.exec(token.href)
        if (annotationMatch) {
          const annotation = findLinkedAnnotation(annotationMatch[1], options.annotations)
          if (annotation && !options.linksAsText) {
            return (
              <AnnotationLink key={key} annotation={annotation}>
                {children}
              </AnnotationLink>
            )
          }
          return (
            <span
              key={key}
              className="text-muted-foreground"
              title={annotation ? undefined : "This annotation could not be found"}
            >
              {children}
            </span>
          )
        }
        const citation = resolveCitation(token.href, options.citations ?? [])
        if (citation && options.onCitation) {
          const kind = citationLinkKind(markdownText(token.text), citation)
          const place = `${citation.filename}, ${citation.label}`
          const spansFiles =
            options.citationsSpanFiles ??
            new Set(options.citations?.map((item) => item.filename)).size > 1
          // The reply's own words are the link. Only a bare place is filled in, since
          // "Page 8" doesn't say which file when there are several.
          const words = kind !== "place" ? children : spansFiles ? place : citation.label
          if (options.linksAsText) return <span key={key}>{words}</span>
          const open = () => options.onCitation?.(citation)
          if (kind === "prose")
            return (
              <CitedWords key={key} place={place} onOpen={open}>
                {words}
              </CitedWords>
            )
          // The label is also what keeps a source's name out of a quoted passage (`lesson-passage-dom.ts`).
          const name = kind === "named" ? markdownText(token.text).replaceAll("*", "") : place
          return (
            <Button
              key={key}
              type="button"
              variant="link"
              className="inline h-auto p-0 align-baseline text-xs font-medium whitespace-normal text-brand underline decoration-brand/40 underline-offset-4"
              title={place}
              aria-label={`Open ${name}`}
              onClick={open}
            >
              {words}
            </Button>
          )
        }
        if (token.href.startsWith("citation:"))
          return (
            <span
              key={key}
              className="text-muted-foreground"
              title="This reference could not be verified"
            >
              {children}
            </span>
          )
        const href = markdownHref(token.href)
        return href && !options.linksAsText ? (
          <a key={key} href={href} target="_blank" rel="noopener noreferrer">
            {children}
          </a>
        ) : (
          <span key={key}>{children}</span>
        )
      }
      case "mention":
        // A name is text as it stands, so `&amp;` in one is not an ampersand.
        return <span key={key}>{options.mentions ? options.mentions.draw(token.raw) : token.raw}</span>
      default:
        return (
          <span key={key}>
            {options.fading && typeof children === "string" ? fadingWords(children) : children}
          </span>
        )
    }
  })
}

/** Whether a fenced block holds a formula rather than code. */
const isMathFence = (language: string): boolean => ["math", "latex", "tex", "katex"].includes(language)

/**
 * Draws block structure with elements that are allowed inside a button, a
 * label or a heading: lists, code, formulas and tables look as they should, but
 * are made of spans and have nothing of their own to press.
 */
function blocksWithin(tokens: Token[], options: RenderOptions): ReactNode {
  return tokens.map((token, key) => {
    switch (token.type) {
      case "space":
      case "checkbox":
        return null
      case "math":
        return <MarkdownMath key={key} text={token.text} display inline within />
      case "code": {
        const language = token.lang?.split(/[\s,]/)[0]?.toLowerCase() ?? ""
        if (isMathFence(language))
          return <MarkdownMath key={key} text={token.text} display inline within />
        return (
          <span key={key} className="markdown-code-block block">
            <code className="block text-left leading-relaxed font-normal tracking-normal whitespace-pre-wrap">
              <HighlightedCode code={token.text} language={token.lang ?? ""} />
            </code>
          </span>
        )
      }
      case "list":
        return (
          <span key={key} className="block space-y-1">
            {(token.items as Tokens.ListItem[]).map((item, index) => (
              <span key={index} className="flex gap-2.5">
                <span aria-hidden={!token.ordered} className="shrink-0 tabular-nums">
                  {token.ordered ? `${Number(token.start) + index}.` : "•"}
                </span>
                <span className="min-w-0 flex-1">{blocksWithin(item.tokens, options)}</span>
              </span>
            ))}
          </span>
        )
      case "table": {
        const rows = [token.header, ...token.rows] as Tokens.TableCell[][]
        return (
          <span key={key} className="block overflow-x-auto">
            {/* Words stay whole, and the table scrolls instead. */}
            <span role="table" className="table border-collapse text-[0.9em] break-normal">
              {rows.map((row, index) => (
                <span key={index} role="row" className="table-row">
                  {row.map((cell, column) => (
                    <span
                      key={column}
                      role={index ? "cell" : "columnheader"}
                      className={cn("table-cell border border-current/15 px-3 py-1.5", !index && "font-semibold")}
                    >
                      {inline(cell.tokens, options)}
                    </span>
                  ))}
                </span>
              ))}
            </span>
          </span>
        )
      }
      case "blockquote":
        return (
          <span key={key} className="block space-y-2 border-l-2 border-brand pl-3">
            {blocksWithin(token.tokens ?? [], options)}
          </span>
        )
      case "hr":
        return <span key={key} className="block h-px bg-current/15" />
      default:
        return (
          <span key={key} className={cn("block", token.type === "heading" && "font-semibold")}>
            {"tokens" in token && token.tokens
              ? inline(token.tokens, options)
              : markdownText("text" in token ? token.text : token.raw)}
          </span>
        )
    }
  })
}

/**
 * Draws Markdown inside a button, a label or a heading. Text on one line is a
 * phrase, so an answer such as "> 5" or "# of packets" keeps its first character
 * instead of turning into a quote or a heading.
 */
function markdownWithin(text: string, options: RenderOptions): ReactNode {
  const within: RenderOptions = { ...options, within: true }
  const tokens = parseMarkdown(text, { math: true }).filter(({ type }) => type !== "space")
  if (tokens.length === 1 && tokens[0].type === "paragraph")
    return inline(tokens[0].tokens ?? [], within)
  const phrase = text.trim()
  return phrase.includes("\n") || tokens[0]?.type === "math" ? (
    <span className="block space-y-2">{blocksWithin(tokens, within)}</span>
  ) : (
    inline(parseInlineMarkdown(phrase), within)
  )
}

/**
 * Creates the Markdown renderer used inside interactive blocks. It keeps citation handling but disables
 * interactive blocks, so nested fences render as code and rendering cannot recurse.
 * @param options Options of the Markdown containing the interactive block.
 * @returns A renderer for block Markdown, or with `inline` set, for Markdown inside a button, a label or a
 * heading: the same formatting, lists, formulas and code, made only of elements allowed there.
 */
function nestedMarkdownRenderer(options: RenderOptions): MarkdownRenderer {
  const nested: RenderOptions = { ...options, interactive: false, fading: false }
  return function renderNestedMarkdown(
    text,
    { inline: inlineOnly = false, linksAsText = false } = {}
  ) {
    return inlineOnly ? (
      markdownWithin(text, { ...nested, linksAsText })
    ) : (
      <div className="chat-markdown">{blocks(parseMarkdown(text, { math: true }), nested)}</div>
    )
  }
}

/**
 * Renderer for standalone interactive blocks outside a Markdown message, such
 * as a practice quiz. Supports code, maths, and tables; nested interactive
 * fences render as code.
 */
export const plainMarkdownRenderer: MarkdownRenderer = nestedMarkdownRenderer({
  streaming: false,
  interactive: false,
})

/**
 * Renderer for exam questions and their answers. As `plainMarkdownRenderer`,
 * but it also draws graphs. A figure shows only what a printed paper would, as
 * its source or exact values could give the answer away.
 */
export const examMarkdownRenderer: MarkdownRenderer = nestedMarkdownRenderer({
  streaming: false,
  interactive: false,
  stillFigures: true,
})

/**
 * Holds one interactive block, and marks it for lesson questions, which quote it whole.
 * @param arriving Whether the reply is being written, when the block settles in where its placeholder was.
 */
function InteractiveBlockFrame({ arriving, children }: { arriving: boolean; children: ReactNode }) {
  // Fixed as it is first drawn, so the end of the reply doesn't stop it part way.
  const [settles] = useState(arriving)
  return (
    <div data-ask-block className={settles ? "settle-in" : undefined}>
      {children}
    </div>
  )
}

/**
 * Renders an interactive fence, or a placeholder while it is still streaming.
 * @param token Fenced code token whose language is interactive.
 * @param language Interactive block language from the fence.
 * @param key React key for the rendered element.
 * @param options Current render options.
 * @returns The interactive view for a complete valid block, a placeholder while streaming, null for
 * a finished invalid quiz or follow-up list (hidden), or undefined for another finished invalid
 * block so the caller shows the source as code.
 */
function interactiveBlock(
  token: Tokens.Code,
  language: InteractiveBlockLanguage,
  key: number,
  options: RenderOptions
): ReactNode | undefined {
  const parsed = parseInteractiveBlock(token.lang ?? "", token.text)
  // While streaming, an unclosed fence may still be growing even if it already parses.
  const complete = !options.streaming || isClosedCodeFence(token.raw)
  if (parsed.ok && complete)
    return (
      <InteractiveBlockFrame key={key} arriving={options.streaming}>
        <InteractiveBlockView
          block={parsed.block}
          streaming={options.streaming}
          renderMarkdown={nestedMarkdownRenderer(options)}
          source={
            <CodeBlock
              code={token.text}
              language={parsed.block.kind === "viz" ? "html" : "json"}
            />
          }
        />
      </InteractiveBlockFrame>
    )
  if (options.streaming)
    return (
      <InteractiveBlockPlaceholder key={key} language={language} info={token.lang ?? ""} />
    )
  // A broken question or follow-up list is only answer keys and JSON to a learner, so it is
  // dropped. Other blocks carry teaching content, so their source still shows as code.
  if (language === "quiz" || language === "followups") return null
  // Likewise a broken change to a page, which would show as JSON; the page itself is as it was.
  if (language === "viz" && token.text.trimStart().startsWith("{"))
    return (
      <p key={key} className="text-muted-foreground">
        The page couldn’t be changed. Ask Blitz to try again.
      </p>
    )
  return undefined
}

/** Renders block structure, keeping wide code and tables inside horizontally scrollable regions. */
function blocks(tokens: Token[], options: RenderOptions): ReactNode {
  return tokens.map((token, key) => {
    switch (token.type) {
      case "math":
        return <MarkdownMath key={key} text={token.text} display />
      case "space":
      case "checkbox":
        return null
      case "heading": {
        const Heading = `h${Math.min(6, token.depth + 1)}` as "h2"
        return (
          <Heading key={key}>{inline(token.tokens ?? [], options)}</Heading>
        )
      }
      case "paragraph":
      case "text":
        return (
          <p key={key}>
            {token.tokens
              ? inline(token.tokens ?? [], options)
              : markdownText(token.text)}
          </p>
        )
      case "code": {
        const language = token.lang?.split(/[\s,]/)[0]?.toLowerCase() ?? ""
        // Teach outline and section markers drive navigation, not reading.
        if (language === "outline" || language === "section") return null
        if (options.interactive && isInteractiveBlockLanguage(language)) {
          const rendered = interactiveBlock(
            token as Tokens.Code,
            language,
            key,
            options
          )
          if (rendered !== undefined) return rendered
        }
        if (options.stillFigures && language === "graph") {
          const parsed = parseInteractiveBlock(token.lang ?? "", token.text)
          if (parsed.ok && parsed.block.kind === "graph")
            return <GraphBlockView key={key} block={parsed.block} still />
          // As for a diagram: its source would only confuse, or give the answer away.
          return (
            <p key={key} className="text-sm text-muted-foreground">
              This graph could not be drawn.
            </p>
          )
        }
        if (isMathFence(language))
          return <MarkdownMath key={key} text={token.text} display />
        if (language === "mermaid")
          return (
            <MarkdownMermaid key={key} source={token.text}>
              {options.stillFigures ? null : <CodeBlock code={token.text} language="mermaid" />}
            </MarkdownMermaid>
          )
        // The raw info string, so an unknown language keeps the case it was written in.
        return (
          <CodeBlock key={key} code={token.text} language={token.lang ?? ""} />
        )
      }
      case "blockquote": {
        const alert =
          /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:[ \t]*\n|$)/i.exec(
            token.text
          )
        if (alert) {
          const label = alert[1].toLowerCase()
          return (
            <aside key={key} className="markdown-alert" aria-label={label}>
              <p className="markdown-alert-title">
                {label[0].toUpperCase() + label.slice(1)}
              </p>
              {blocks(
                parseMarkdown(token.text.slice(alert[0].length), {
                  math: true,
                  mentions: options.mentions?.named,
                }),
                options
              )}
            </aside>
          )
        }
        return (
          <blockquote key={key}>
            {blocks(token.tokens ?? [], options)}
          </blockquote>
        )
      }
      case "hr":
        return <hr key={key} />
      case "list": {
        const List = token.ordered ? "ol" : "ul"
        return (
          <List
            key={key}
            start={token.ordered ? Number(token.start) : undefined}
          >
            {(token.items as Tokens.ListItem[]).map((item, index) => (
              <li key={index} className={item.task ? "markdown-task" : undefined}>
                {item.task ? (
                  <span
                    role="img"
                    aria-label={item.checked ? "Completed" : "Incomplete"}
                    className="markdown-task-box"
                  >
                    {item.checked ? "☑" : "☐"}
                  </span>
                ) : null}
                {blocks(item.tokens, options)}
              </li>
            ))}
          </List>
        )
      }
      case "table":
        return (
          <div
            key={key}
            className="markdown-table group/table"
            tabIndex={0}
            role="region"
            aria-label="Table"
          >
            <CopyTableButton
              text={[
                token.header
                  .map((cell: Tokens.TableCell) => markdownText(cell.text))
                  .join("\t"),
                ...token.rows.map((row: Tokens.TableCell[]) =>
                  row
                    .map((cell: Tokens.TableCell) => markdownText(cell.text))
                    .join("\t")
                ),
              ].join("\n")}
            />
            <table>
              <thead>
                <tr>
                  {token.header.map((cell: Tokens.TableCell, i: number) => (
                    <th key={i}>{inline(cell.tokens, options)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {token.rows.map((row: Tokens.TableCell[], i: number) => (
                  <tr key={i}>
                    {row.map((cell, j) => (
                      <td key={j}>{inline(cell.tokens, options)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      default:
        return <p key={key}>{markdownText(token.raw)}</p>
    }
  })
}

/** How many of the last blocks of a reply being written fade in. The one before last may not have finished. */
const FADING_BLOCKS = 2

/**
 * Draws one block of a reply. While the reply is written, the blocks above the
 * one being added to say the same thing each time and are left alone.
 */
const TopLevelBlock = memo(
  function TopLevelBlock({ token, options }: { token: Token; options: RenderOptions }) {
    return blocks([token], options)
  },
  (before, after) =>
    before.options.streaming &&
    after.options.streaming &&
    before.token.type === after.token.type &&
    before.token.raw === after.token.raw &&
    sameValue(before.options, after.options)
)

/** Displays selectable Markdown and safely reparses unfinished streaming syntax. */
export const Markdown = memo(function Markdown({
  text,
  streaming,
  wide = false,
  arriving = false,
  ...options
}: MarkdownProps) {
  const interactive = useInteractiveBlocks()
  const isStreaming = streaming ?? interactive.streaming ?? false
  const tokens = parseMarkdown(text, { math: true, mentions: options.mentions?.named })
  return (
    <div className={wide ? "chat-markdown markdown-wide" : "chat-markdown"}>
      {tokens.map((token, index) => (
        <TopLevelBlock
          key={index}
          token={token}
          options={{
            ...options,
            streaming: isStreaming,
            interactive: true,
            fading: arriving || (isStreaming && index >= tokens.length - FADING_BLOCKS),
          }}
        />
      ))}
    </div>
  )
})

/** Formulas KaTeX refuses to set within a line of text. */
const DISPLAY_ONLY_MATH = /\\tag\b|\\begin\{(?:align|alignat|gather|equation|CD)\*?\}/

/**
 * Shows a passage quoted from a lesson or a reply, inline. Quotes keep their
 * maths as TeX, so that is drawn; everything else stays literal, because a
 * quoted line of code isn't Markdown.
 *
 * @param text - The quote.
 */
export function QuotedPassage({ text }: { text: string }) {
  return splitMath(text).map((part, index) =>
    typeof part === "string" ? (
      part
    ) : (
      // KaTeX numbers equations down the page, so a quoted one counts on its own.
      <span key={index} className="[counter-reset:katexEqnNo]">
        <MarkdownMath text={part.text} display={DISPLAY_ONLY_MATH.test(part.text)} inline />
      </span>
    )
  )
}
