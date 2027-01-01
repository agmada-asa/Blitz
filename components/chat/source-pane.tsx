"use client"

/**
 * Presents cited source passages beside chat or in a full-screen mobile dialog.
 *
 * Every citation shows its extracted passage. When Blitz can draw the
 * original (`originalViewer` in `lib/source-viewers.ts`), the reader opens on
 * it instead: PDF pages, PowerPoint slides, a Word document, or formatted
 * Markdown, each at the cited place with the passage highlighted.
 *
 * Beside a chat on desktop, the reader's left edge drags to resize it, and the
 * width is remembered in this browser. `use-list-room` decides whether the list
 * of chats stays beside them.
 */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type Ref } from "react"
import { useQuery } from "convex/react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { CHAT_MIN_WIDTH } from "@/components/chat/use-list-room"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { CancelIcon } from "@/components/ui/icon"
import { Markdown } from "@/components/ui/markdown"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { DocumentReader, SlidesReader } from "@/components/ui/original-readers"
import { PdfReader } from "@/components/ui/pdf-reader"
import { ResizeHandle } from "@/components/ui/resize-handle"
import { usePaneWidth } from "@/hooks/use-pane-width"
import { useSidePaneRoom } from "@/hooks/use-side-pane-room"
import { citationOriginalUrl } from "@/lib/citations"
import {
  clearQuoteHighlight,
  highlightQuote,
  scrollRangeIntoView,
} from "@/lib/client/source-highlight"
import { markdownHref } from "@/lib/markdown"
import {
  citedSlide,
  ORIGINAL_VIEWER_LABELS,
  originalViewer,
} from "@/lib/source-viewers"
import { cn } from "@/lib/utils"

/**
 * Shows Markdown source text formatted, scrolled to the cited passage with it
 * highlighted.
 *
 * @param text The source's extracted Markdown (or the cited section of a book).
 * @param quote The cited passage within it.
 */
function FormattedReader({ text, quote }: { text: string; quote: string }) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const scroller = scrollRef.current
    const body = bodyRef.current
    if (!scroller || !body) return
    const range = highlightQuote(body, quote)
    if (range) scrollRangeIntoView(range, scroller)
    return clearQuoteHighlight
  }, [text, quote])
  return (
    <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
      <div ref={bodyRef} className="text-sm leading-7 break-words">
        <Markdown text={text} />
      </div>
    </div>
  )
}

/** Identifies one citation through its owning saved message. */
export type SourceSelection = {
  chatId: Id<"workspaceChats">
  messageId: Id<"workspaceChatMessages">
  citationId: string
}

/** Identifies a source citation attached to a project learning item. */
export type LearningSourceSelection = {
  kind: "learning"
  projectId: Id<"projects">
  sourceId: Id<"sources">
  filename: string
  locator?: string
}

/** Where the chat source reader's dragged width is saved in this browser. */
const SOURCE_PANE_WIDTH_KEY = "blitz.chat.sourcePaneWidth"

/** The source reader's narrowest width, matching the `24rem` in `SOURCE_WIDTH`. */
const SOURCE_PANE_MIN_WIDTH = 384

/**
 * Sets `--source`, the reader's width: what it was dragged to or what suits the
 * window, as long as the chat keeps 30rem beside it. `--source-list` is the
 * width of the list of chats, when that stays too.
 */
const SOURCE_WIDTH =
  "[--source:max(24rem,min(var(--source-width,min(45vw,680px)),calc(100%-30rem-var(--source-list,0px))))]"

/**
 * Displays an independently scrollable source reader beside a chat, and restores
 * focus when dismissed. It grows out of the window's right edge, over a part of
 * the page that gets wider with it. On a smaller screen it is a dialog.
 *
 * @param props.leaving - Whether it has been closed and is only drawn until it has gone.
 * @param props.moving - Whether it is on its way in or out.
 * @param props.onWidth - Called with the width it was dragged to, or null without one, as it opens and with each change.
 */
export function SourcePane({
  selection,
  leaving,
  moving,
  onWidth,
  onClose,
}: {
  selection: SourceSelection
  leaving: boolean
  moving: boolean
  onWidth: (dragged: number | null) => void
  onClose: () => void
}) {
  const desktop = useSidePaneRoom()
  const closeRef = useRef<HTMLButtonElement>(null)
  const asideRef = useRef<HTMLElement>(null)
  /** What had the keyboard before, which gets it back. */
  const previousRef = useRef<HTMLElement | null>(null)
  const shown = `${selection.messageId}:${selection.citationId}`
  // Without scrolling to what gets it, since the chat keeps its place as its width changes.
  useEffect(() => {
    const active = document.activeElement
    const inPane = asideRef.current?.contains(active)
    if (leaving) {
      if ((inPane || active === document.body) && previousRef.current?.isConnected)
        previousRef.current.focus({ preventScroll: true })
      return
    }
    if (!inPane) previousRef.current = active instanceof HTMLElement ? active : null
    closeRef.current?.focus({ preventScroll: true })
  }, [shown, leaving])
  const paneWidth = usePaneWidth(SOURCE_PANE_WIDTH_KEY)
  // Before it is painted, so the list goes in the same movement when there is no room for it.
  useLayoutEffect(() => onWidth(paneWidth.width), [onWidth, paneWidth.width])
  const reader = <SourceReader key={shown} selection={selection} />
  if (!desktop)
    return (
      <Dialog
        open={!leaving}
        onOpenChange={(open) => {
          if (!open) onClose()
        }}
      >
        <DialogContent
          className="h-[100dvh] max-h-none max-w-none rounded-none p-0 sm:max-w-none"
          aria-describedby={undefined}
        >
          <DialogTitle className="sr-only">Source reader</DialogTitle>
          {reader}
        </DialogContent>
      </Dialog>
    )
  const style =
    paneWidth.width === null
      ? undefined
      : ({ "--source-width": `${paneWidth.width}px` } as CSSProperties)
  return (
    <>
      <aside
        ref={asideRef}
        aria-label="Source reader"
        inert={leaving}
        className={cn(
          SOURCE_WIDTH,
          "absolute inset-y-0 right-0 w-(--source) nav-sidebar:pt-[max(0.75rem,var(--pane-top))] nav-sidebar:pr-3 nav-sidebar:pb-3"
        )}
        style={style}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.stopPropagation()
            onClose()
          }
        }}
      >
        <ResizeHandle
          label="Resize source reader"
          min={SOURCE_PANE_MIN_WIDTH}
          max={() =>
            (asideRef.current?.parentElement?.clientWidth ?? window.innerWidth) -
            CHAT_MIN_WIDTH
          }
          onResize={paneWidth.resize}
          onResizeEnd={paneWidth.save}
          onReset={paneWidth.reset}
        />
        <div
          data-leaving={leaving || undefined}
          data-moving={moving || undefined}
          className="h-full pane-growth"
        >
          {/* With the logo menu the pane reaches the top right corner, where Windows and Linux keep the window's buttons. */}
          <div className="relative h-full nav-menu:bg-background nav-menu:[--close-end:var(--controls-width)] nav-sidebar:floating-panel">
            <div className="flex h-full flex-col pane-contents">
              <CloseSourceButton ref={closeRef} onClick={onClose} />
              {reader}
            </div>
          </div>
        </div>
      </aside>
      {/* Takes the reader's room from the chat. With the logo menu it is also the line between them. */}
      <div
        aria-hidden="true"
        data-pane={leaving ? "closed" : "open"}
        className={cn(
          SOURCE_WIDTH,
          "pointer-events-none relative shrink-0 nav-menu:border-l",
          leaving ? "w-0" : "w-(--source) starting:w-0",
          moving && "pane-moves"
        )}
        style={style}
      />
    </>
  )
}

/**
 * The button that closes a source, over the top right corner of a `SourceReader`.
 * Goes before the reader in a positioned element. `--close-end` moves it in from
 * the right, along with the room the reader leaves for it.
 */
export function CloseSourceButton({
  ref,
  onClick,
}: {
  ref?: Ref<HTMLButtonElement>
  onClick: () => void
}) {
  return (
    <Button
      ref={ref}
      type="button"
      variant="ghost"
      size="icon-pill"
      className="absolute top-1.5 right-[calc(0.5rem+var(--close-end,0px))] z-10 text-muted-foreground hover:text-foreground"
      data-close-pane=""
      aria-label="Close source"
      title="Close source"
      onClick={onClick}
    >
      <CancelIcon aria-hidden="true" />
    </Button>
  )
}

/** Keeps the top right of a reader clear for the button that closes it. */
const CLOSE_ROOM = "pr-[calc(3.5rem+var(--close-end,0px))]"

/**
 * Loads the source by citation identity and scrolls directly to the highlighted saved passage.
 * @param underTabs Whether a row of tabs above it has the close button, so its header leaves no room for one.
 */
export function SourceReader({
  selection,
  underTabs = false,
}: {
  selection: SourceSelection | LearningSourceSelection
  underTabs?: boolean
}) {
  const chatResult = useQuery(
    api.chatCitations.read,
    "kind" in selection ? "skip" : selection
  )
  const learningResult = useQuery(
    api.learning.readSourceCitation,
    "kind" in selection
      ? {
          projectId: selection.projectId,
          sourceId: selection.sourceId,
          locator: selection.locator,
        }
      : "skip"
  )
  const result = "kind" in selection ? learningResult : chatResult
  const viewer = result
    ? originalViewer({
        mimeType: result.mimeType,
        filename: result.citation.filename,
        fileUrl: result.fileUrl,
        textLength: result.text.length,
      })
    : undefined
  const markerRef = useRef<HTMLElement>(null)
  const [tab, setTab] = useState("")
  // The original opens first when it can be drawn; the passage is one tap away.
  const activeTab = tab || (viewer ? "original" : "passage")
  useEffect(() => {
    if (activeTab === "passage")
      markerRef.current?.scrollIntoView({
        block: "center",
        behavior: "instant",
      })
  }, [result, activeTab])
  if (result === undefined)
    return (
      <p role="status" className={cn("p-5", !underTabs && CLOSE_ROOM)}>
        Loading source…
      </p>
    )
  if (!result)
    return (
      <p role="alert" className={cn("p-5", !underTabs && CLOSE_ROOM)}>
        This citation is no longer available. Return to the chat and ask for a
        new reference.
      </p>
  )
  const { citation, text, startOffset, endOffset, fileUrl, mimeType } = result
  // Opens the PDF page, or the web page scrolled to the passage, when the source allows it.
  const original = citationOriginalUrl(citation, {
    fileUrl,
    mimeType,
    webUrl: result.originalUrl ? markdownHref(result.originalUrl) : undefined,
  })
  const newTabUrl = "kind" in selection
    ? `/sources/learning-view?projectId=${encodeURIComponent(selection.projectId)}&sourceId=${encodeURIComponent(selection.sourceId)}${selection.locator ? `&locator=${encodeURIComponent(selection.locator)}` : ""}`
    : `/sources/view?chatId=${encodeURIComponent(selection.chatId)}&messageId=${encodeURIComponent(selection.messageId)}&citationId=${encodeURIComponent(selection.citationId)}`
  return (
    <section className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <header className={cn("border-b", underTabs ? "pr-5" : CLOSE_ROOM)}>
        {/* Moves the window, so it stops short of the close button and of the
            pane's edge, which come before it (`app/navigation.css`). */}
        <div data-window-drag="" className="ml-2 space-y-2 py-4 pl-3">
          <h2 className="font-medium break-words">{citation.filename}</h2>
          <p className="text-sm text-muted-foreground">{citation.label}</p>
          <div className="flex flex-wrap gap-3">
            <Button asChild variant="link" className="h-auto p-0 text-xs">
              {/* Keeps the referrer so the new tab counts as reached from Blitz
                  and stays in this browser (`lib/client/desktop-links.ts`). */}
              <a href={newTabUrl} target="_blank" rel="noopener">
                Open in new tab
              </a>
            </Button>
            {original ? (
              <Button asChild variant="link" className="h-auto p-0 text-xs">
                <a href={original} target="_blank" rel="noopener noreferrer">
                  Open original
                </a>
              </Button>
            ) : null}
          </div>
        </div>
      </header>
      <Tabs
        value={activeTab}
        onValueChange={setTab}
        className="min-h-0 flex-1 gap-0"
      >
        <TabsList className="mx-5 mt-3 shrink-0" aria-label="Source view">
          <TabsTrigger value="passage">Passage</TabsTrigger>
          {viewer ? (
            <TabsTrigger value="original">
              {ORIGINAL_VIEWER_LABELS[viewer]}
            </TabsTrigger>
          ) : null}
        </TabsList>
        <TabsContent
          value="passage"
          forceMount
          className="min-h-0 flex-1 overflow-y-auto px-5 py-5 data-[state=inactive]:hidden"
        >
          {result.snapshotOnly ? (
            <p className="mb-4 text-xs text-muted-foreground">
              Showing the passage saved with this reply.
            </p>
          ) : null}
          <div className="text-sm leading-7 break-words whitespace-pre-wrap">
            {text.slice(0, startOffset)}
            <mark
              ref={markerRef}
              className="rounded-sm bg-brand/20 text-foreground outline-2 outline-brand/40"
              tabIndex={-1}
            >
              {text.slice(startOffset, endOffset)}
            </mark>
            {text.slice(endOffset)}
          </div>
        </TabsContent>
        {viewer === "pdf" && fileUrl ? (
          <TabsContent
            value="original"
            forceMount
            className="min-h-0 flex-1 overflow-y-auto px-4 py-4 data-[state=inactive]:hidden"
          >
            <PdfReader
              url={fileUrl}
              initialPage={citation.page ?? 1}
              quote={citation.text}
            />
          </TabsContent>
        ) : viewer ? (
          // Other originals load each time their tab opens, so they scroll to the passage again.
          <TabsContent
            value="original"
            className="flex min-h-0 flex-1 flex-col"
          >
            {viewer === "slides" && fileUrl ? (
              <SlidesReader
                url={fileUrl}
                slide={citedSlide(citation)}
                quote={citation.text}
              />
            ) : viewer === "document" && fileUrl ? (
              <DocumentReader url={fileUrl} quote={citation.text} />
            ) : (
              <FormattedReader text={text} quote={citation.text} />
            )}
          </TabsContent>
        ) : null}
      </Tabs>
    </section>
  )
}
