"use client"

/**
 * Renders an interactive page from a ```viz Markdown block: its title and status, the page itself in
 * `VizFrame`, and the buttons it suggests, which Blitz draws and the learner presses.
 *
 * A page changed by a later reply is drawn there, and its earlier places point to it. "Open larger"
 * fills the screen with the same running frame, so nothing the learner did in it is lost.
 */
import { useMemo, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { ArrowDownIcon, CancelIcon, ExpandIcon } from "@/components/ui/icon"
import {
  useInteractiveBlocks,
  type VizPageUse,
} from "@/components/ui/interactive-blocks/context"
import {
  VizFrame,
  type VizFrameMessage,
} from "@/components/ui/interactive-blocks/viz-frame"
import { SourceDetails } from "@/components/ui/source-details"
import type { VizBlock, VizUpdateBlock } from "@/lib/interactive-blocks"
import { cn } from "@/lib/utils"
import { vizUsesRoom } from "@/lib/viz-document"
import {
  readVizNote,
  readVizOffers,
  readVizState,
  type VizOffer,
} from "@/lib/viz-pages"

/** Name for a page that wasn't given one. */
const UNTITLED = "Interactive page"

/**
 * Renders one page block, in whichever of its places in the chat this is.
 * @param block Validated page, or changes to one.
 * @param children Source view, normally the highlighted HTML code block.
 */
export function VizBlockView({
  block,
  children,
}: {
  block: VizBlock | VizUpdateBlock
  children: ReactNode
}) {
  const { findPage } = useInteractiveBlocks()
  const use = findPage?.(block)
  if (use && !use.current) return <MovedPage use={use} />
  const html = use ? use.page.html : block.kind === "viz" ? block.html : undefined
  // A change to a page needs that page, and a reply that stopped partway has only some of one.
  if (html === undefined || (findPage && !use))
    return (
      <p className="interactive-block text-muted-foreground">
        {block.kind === "viz"
          ? "This page wasn’t finished."
          : "The page this changes is no longer in the chat."}
      </p>
    )
  return (
    <PageCard html={html} title={use?.page.title ?? block.title} use={use}>
      {children}
    </PageCard>
  )
}

/** Stands in for a page that a later reply changed, and goes to it. */
function MovedPage({ use: { page } }: { use: VizPageUse }) {
  return (
    <button
      type="button"
      className="interactive-block flex min-h-12 w-full cursor-pointer items-center gap-2 rounded-[18px] border border-border px-4.5 py-2 text-left text-[15px] text-muted-foreground transition-colors outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring md:rounded-[22px] md:px-6"
      onClick={(event) => {
        const chat = event.currentTarget.closest("section, main") ?? document
        chat
          .querySelector(`[data-viz-page="${CSS.escape(page.key)}"]`)
          ?.scrollIntoView({ behavior: scrollBehavior(), block: "start" })
      }}
    >
      <span className="min-w-0 flex-1 font-medium text-foreground">{page.title ?? UNTITLED}</span>
      In a later reply
      <ArrowDownIcon aria-hidden="true" className="size-4 shrink-0" />
    </button>
  )
}

/** A button under a page: a question it sends, or a link to somewhere in Blitz. */
type PageButton = { label: string; href?: string; onClick?: () => void }

/** Smooth scrolling, unless the learner asked for less motion. */
function scrollBehavior(): ScrollBehavior {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth"
}

/**
 * Renders a page where it lives now.
 * @param use How the chat keeps the page, or nothing when it stands alone.
 * @param children The source view.
 */
function PageCard({
  html,
  title: givenTitle,
  use,
  children,
}: {
  html: string
  title: string | undefined
  use: VizPageUse | undefined
  children: ReactNode
}) {
  const title = givenTitle ?? UNTITLED
  const usesRoom = useMemo(() => vizUsesRoom(html), [html])
  const dialogRef = useRef<HTMLDialogElement>(null)
  const footerRef = useRef<HTMLDivElement>(null)
  /** Whether the learner has used the page since it opened, when its new buttons should be in view. */
  const usedRef = useRef(false)
  /** The buttons shown, as JSON, and the wait for what the page offers next to settle. */
  const offeredRef = useRef("[]")
  const offerTimerRef = useRef<number | undefined>(undefined)
  const [full, setFull] = useState(false)
  /** The status the page last gave, which may be none; until it gives one, the saved status stands. */
  const [reported, setReported] = useState<{ note?: string }>()
  const note = (reported ?? use)?.note
  const [offers, setOffers] = useState<VizOffer[]>([])
  const [error, setError] = useState("")

  /** Fills the screen with the frame that is already running. */
  function openFull(): void {
    const dialog = dialogRef.current
    if (!dialog) return
    // The dialog is shown in place as part of the reply; only a closed one can open over the screen.
    dialog.close()
    dialog.showModal()
    setFull(true)
  }

  /** Puts the frame back in the reply. */
  function closeFull(): void {
    const dialog = dialogRef.current
    if (!dialog) return
    if (dialog.open) dialog.close()
    // Unlike `show`, this doesn't move focus, which the browser has just put back where it was.
    dialog.setAttribute("open", "")
    setFull(false)
  }

  /** Acts on what the page asked for, after checking it. */
  function receive({ type, data, used = false }: VizFrameMessage): void {
    if (type === "escape") {
      if (full) closeFull()
    } else if (type === "error") {
      if (typeof data.message === "string") setError(data.message)
    } else if (type === "offer") {
      const next = readVizOffers(data.items)
      // A page offers again each time it draws, often clearing first and usually the same things, so
      // act on where it ends up, and only when that is new.
      window.clearTimeout(offerTimerRef.current)
      offerTimerRef.current = window.setTimeout(() => {
        const offered = JSON.stringify(next)
        if (offered === offeredRef.current) return
        offeredRef.current = offered
        setOffers(next)
        // The buttons can land behind the composer, so bring them out once they are drawn. By then a
        // page that saves after offering has said whether the learner is using it.
        if (next.length && !full)
          window.setTimeout(() => {
            if (usedRef.current)
              footerRef.current?.scrollIntoView({ behavior: scrollBehavior(), block: "nearest" })
          }, 100)
      }, 30)
    } else {
      const state = readVizState(data.state)
      if (!state) return setError("The page's state isn't an object under 8,000 characters, so it wasn't kept.")
      usedRef.current ||= used
      const status = readVizNote(data.note)
      setReported({ note: status })
      use?.onSave({ state, note: status, used })
    }
  }

  const buttons = offers.flatMap((offer): PageButton[] => {
    if (offer.kind === "ask")
      return use?.onAsk ? [{ label: offer.label, onClick: () => ask(offer.label) }] : []
    const href = use?.hrefFor?.(offer)
    return href ? [{ label: offer.label, href }] : []
  })

  const firstLink = buttons.findIndex(({ href }) => href)

  /** Sends a question to the chat, leaving full screen so the reply can be seen. */
  function ask(text: string, problem?: string): void {
    if (full) closeFull()
    use?.onAsk?.(text, problem)
  }

  return (
    <figure
      className={cn("interactive-block min-w-0", usesRoom && "wide-page")}
      data-viz-page={use?.page.key}
    >
      {/* Always open: in the reply it is an ordinary box, and full screen is the same box shown modally. */}
      <dialog
        ref={(dialog) => {
          dialogRef.current = dialog
          // Set here because React would not put it back after `close` takes it off.
          if (dialog && !dialog.open) dialog.setAttribute("open", "")
        }}
        role={full ? undefined : "group"}
        aria-label={title}
        onCancel={(event) => {
          event.preventDefault()
          closeFull()
        }}
        onClose={() => {
          // The browser can close it without asking first, on a second Escape.
          if (!dialogRef.current?.open) closeFull()
        }}
        className={cn(
          "m-0 flex flex-col bg-card text-card-foreground",
          full
            ? "fixed inset-0 h-dvh max-h-none w-screen max-w-none border-0 pt-[max(1rem,var(--window-top),env(safe-area-inset-top))] pr-[max(1rem,env(safe-area-inset-right))] pb-[max(1rem,env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))] md:px-8 md:pt-[max(1.5rem,var(--window-top))] md:pb-6"
            : "wide-block static w-full max-w-full rounded-[18px] border border-border p-4 md:rounded-[22px] md:px-6 md:py-5"
        )}
      >
        <div className="mb-2 flex min-h-10 items-center gap-2.5">
          <div className="min-w-0 flex-1 text-lg leading-snug font-semibold tracking-[-0.01em] md:text-xl">
            {givenTitle}
          </div>
          {note ? (
            <span className="max-w-[45%] text-right text-[15px] leading-snug text-muted-foreground tabular-nums">{note}</span>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="icon-pill"
            className="-mr-2 shrink-0 text-muted-foreground"
            aria-label={full ? `Close ${title}` : `Open ${title} larger`}
            title={full ? "Close" : "Open larger"}
            onClick={full ? closeFull : openFull}
          >
            {full ? <CancelIcon /> : <ExpandIcon />}
          </Button>
        </div>
        <VizFrame
          html={html}
          title={title}
          start={use && !use.ready ? undefined : { state: use?.state, study: use?.study }}
          full={full}
          onMessage={receive}
        />
        {buttons.length ? (
          <div ref={footerRef} className="mt-3 flex scroll-mb-52 flex-wrap gap-2">
            {buttons.map(({ label, href, onClick }, index) => (
              <Button
                key={`${index}-${label}`}
                type="button"
                // One main action at most: the first place it offers to go.
                variant={index === firstLink ? "brand" : "secondary"}
                size="pill"
                className={cn(
                  "h-auto min-h-11 max-w-full py-2 text-left whitespace-normal no-underline!",
                  // Links in a reply are coloured as links, which these are not.
                  index === firstLink ? "text-brand-foreground!" : "text-secondary-foreground!"
                )}
                asChild={Boolean(href)}
                onClick={onClick}
              >
                {href ? <Link href={href}>{label}</Link> : label}
              </Button>
            ))}
          </div>
        ) : null}
        {error ? (
          <div role="status" className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <p className="text-[15px] text-muted-foreground">Something in this page isn’t working.</p>
            {use?.onAsk ? (
              <Button
                type="button"
                variant="secondary"
                size="pill-sm"
                onClick={() => ask(`Something in “${title}” isn’t working. Can you fix it?`, error)}
              >
                Ask Blitz to fix it
              </Button>
            ) : null}
          </div>
        ) : null}
      </dialog>
      <SourceDetails label="View source">{children}</SourceDetails>
    </figure>
  )
}
