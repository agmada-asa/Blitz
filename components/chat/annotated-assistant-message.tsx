"use client"

/** Owns text selection detection, highlight overlays, and anchored floating chips on model replies. */

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react"
import { QuoteUpIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  FloatingAnnotationChip,
  type FloatingAnnotation,
} from "@/components/chat/floating-annotation-chip"
import { Markdown, type ChatAnnotation } from "@/components/ui/markdown"
import { useTypingOnSelection } from "@/hooks/use-typing-on-selection"
import type { CitationLink } from "@/lib/citations"
import {
  quoteFromRange,
  rangeOfQuote,
  rectsOfQuote,
} from "@/lib/client/lesson-passage-dom"

/** Bounding rectangle relative to the parent message container. */
type RelativeRect = {
  left: number
  top: number
  width: number
  height: number
}

/** Positioned highlight and anchored chip for one annotation. */
type PositionedAnnotation = {
  annotation: FloatingAnnotation
  rects: RelativeRect[]
  chipPosition: { left: number; top: number }
}

/** Properties for displaying an assistant message with interactive annotation overlays. */
interface AnnotatedAssistantMessageProps {
  messageId: string
  content: string
  citations?: readonly CitationLink[]
  /** Whether the reply's passages come from more than one file. */
  citationsSpanFiles?: boolean
  annotations?: readonly FloatingAnnotation[]
  allChatAnnotations?: readonly ChatAnnotation[]
  isReadOnly?: boolean
  expandedAnnotationId?: string
  onToggleExpand?: (id: string) => void
  onCitation?: (citation: CitationLink) => void
  /** Opens a note on the selected words, holding `typed` when typing is what started it. */
  onAddAnnotation?: (selectedText: string, typed?: string) => void
  onSaveAnnotation?: (id: string, note: string, withEnter?: boolean) => void
  onDeleteAnnotation?: (id: string) => void
}

/** Used when a reply has no annotations, so their measuring isn't set up again each render. */
const NO_ANNOTATIONS: readonly FloatingAnnotation[] = []

/** Renders an assistant message with text-selection triggers, highlights, and floating numbered chips. */
export function AnnotatedAssistantMessage({
  messageId,
  content,
  citations,
  citationsSpanFiles,
  annotations = NO_ANNOTATIONS,
  allChatAnnotations,
  isReadOnly = false,
  expandedAnnotationId,
  onToggleExpand,
  onCitation,
  onAddAnnotation,
  onSaveAnnotation,
  onDeleteAnnotation,
}: AnnotatedAssistantMessageProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const [positionedAnnotations, setPositionedAnnotations] = useState<
    PositionedAnnotation[]
  >([])
  const [pendingSelection, setPendingSelection] = useState<{
    text: string
    position: { left: number; top: number }
  } | null>(null)

  /** Measures the bounding boxes of all annotations on this message. */
  const measureAnnotations = useCallback(() => {
    const container = containerRef.current
    const contentEl = contentRef.current
    if (!container || !contentEl || !annotations.length) {
      // Keeping an already empty list spares a second render of every reply without annotations.
      setPositionedAnnotations((current) => (current.length ? [] : current))
      return
    }

    const containerRect = container.getBoundingClientRect()
    const positioned: PositionedAnnotation[] = []

    for (const annotation of annotations) {
      const range = rangeOfQuote(contentEl, annotation.selectedText)
      if (range) {
        const clientRects = rectsOfQuote(contentEl, range)
        if (clientRects.length > 0) {
          const rects: RelativeRect[] = clientRects.map((rect) => ({
            left: rect.left - containerRect.left,
            top: rect.top - containerRect.top,
            width: rect.width,
            height: rect.height,
          }))
          const lastRect = rects[rects.length - 1]
          positioned.push({
            annotation,
            rects,
            chipPosition: {
              left: Math.min(
                containerRect.width - 24,
                Math.max(0, lastRect.left + lastRect.width)
              ),
              top: lastRect.top,
            },
          })
          continue
        }
      }

      // Fallback position if text was not found
      positioned.push({
        annotation,
        rects: [],
        chipPosition: {
          left: containerRect.width - 24,
          top: 8 + positioned.length * 24,
        },
      })
    }

    setPositionedAnnotations(positioned)
  }, [annotations])

  /**
   * Re-measures on mount, resize, or content/annotation updates. A new note's card opens in the
   * same commit, so its field has the focus before the next key when typing is what started it.
   */
  useLayoutEffect(() => {
    measureAnnotations()
    const container = containerRef.current
    if (!container || typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(() => measureAnnotations())
    observer.observe(container)
    return () => observer.disconnect()
  }, [measureAnnotations, content])

  /** Evaluates current window selection and positions the Annotate button if valid. */
  const evaluateSelection = useCallback(() => {
    if (isReadOnly) return

    const selection = window.getSelection()
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
      setPendingSelection(null)
      return
    }

    const container = containerRef.current
    const contentEl = contentRef.current
    if (!container || !contentEl) return

    const selected = selection.getRangeAt(0)
    // Ensure the selection starts inside this message's content
    if (!contentEl.contains(selected.startContainer)) {
      setPendingSelection(null)
      return
    }

    const { text: selectedText, range } = quoteFromRange(selected)
    if (selectedText.length < 2) {
      setPendingSelection(null)
      return
    }

    const validRects = rectsOfQuote(contentEl, range)
    if (!validRects.length) {
      setPendingSelection(null)
      return
    }

    const lastRect = validRects[validRects.length - 1]
    const containerRect = container.getBoundingClientRect()
    const buttonWidth = 84
    const rawLeft = lastRect.right - containerRect.left
    const rawTop = lastRect.bottom - containerRect.top + 6

    setPendingSelection({
      text: selectedText,
      position: {
        left: Math.max(
          8,
          Math.min(
            containerRect.width - buttonWidth - 8,
            rawLeft - buttonWidth / 2
          )
        ),
        top: Math.max(0, rawTop),
      },
    })
  }, [isReadOnly])

  /** Clears selection trigger on click outside or document selection clear. */
  useEffect(() => {
    const handleDocumentSelectionChange = (): void => {
      const selection = window.getSelection()
      if (!selection || selection.isCollapsed) {
        setPendingSelection(null)
      }
    }
    document.addEventListener("selectionchange", handleDocumentSelectionChange)
    document.addEventListener("mouseup", evaluateSelection)
    document.addEventListener("keyup", evaluateSelection)
    return () => {
      document.removeEventListener(
        "selectionchange",
        handleDocumentSelectionChange
      )
      document.removeEventListener("mouseup", evaluateSelection)
      document.removeEventListener("keyup", evaluateSelection)
    }
  }, [evaluateSelection])

  /** Opens a note on the selected words, with whatever was typed to start it. */
  const annotateSelection = (typed?: string): void => {
    if (!pendingSelection) return
    onAddAnnotation?.(pendingSelection.text, typed)
    window.getSelection()?.removeAllRanges()
    setPendingSelection(null)
  }
  useTypingOnSelection(pendingSelection !== null && !isReadOnly, annotateSelection)

  return (
    <div
      ref={containerRef}
      data-message-id={messageId}
      className="relative min-w-0"
    >
      {/* Ranges inside scrollable Markdown can extend past the message edge. */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-x-clip">
        {positionedAnnotations.flatMap(({ annotation, rects }) =>
          rects.map((rect, index) => (
            <div
              key={`hl-${annotation.id}-${index}`}
              className="absolute rounded-xs border-b-2 border-brand/60 bg-brand/18"
              style={{
                left: rect.left,
                top: rect.top,
                width: rect.width,
                height: rect.height,
              }}
            />
          ))
        )}
      </div>

      {/* Floating numbered chips */}
      {positionedAnnotations.map(({ annotation, chipPosition }) => (
        <FloatingAnnotationChip
          key={annotation.id}
          annotation={annotation}
          position={chipPosition}
          isExpanded={expandedAnnotationId === annotation.id}
          isReadOnly={isReadOnly || annotation.isDraft === false}
          onToggleExpand={(id) => onToggleExpand?.(id)}
          onSave={(id, note, withEnter) => onSaveAnnotation?.(id, note, withEnter)}
          onDelete={(id) => onDeleteAnnotation?.(id)}
        />
      ))}

      {/* Floating Annotate trigger on active text selection */}
      {pendingSelection ? (
        <div
          className="absolute z-30 pointer-events-auto animate-in fade-in-0 duration-100"
          style={{
            left: `${pendingSelection.position.left}px`,
            top: `${pendingSelection.position.top}px`,
          }}
        >
          <button
            type="button"
            title="Annotate this, or just start typing"
            className="flex items-center gap-1.5 rounded-full bg-brand px-2.5 py-1 text-xs font-semibold text-brand-foreground shadow-md transition-all hover:scale-105 hover:brightness-110 cursor-pointer focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            onMouseDown={(event) => {
              event.preventDefault()
              event.stopPropagation()
              annotateSelection()
            }}
          >
            <HugeiconsIcon icon={QuoteUpIcon} size={13} strokeWidth={2.2} />
            Annotate
          </button>
        </div>
      ) : null}

      {/* Rendered Markdown with citation & annotation hyperlink support */}
      <div ref={contentRef}>
        <Markdown
          text={content}
          citations={citations}
          citationsSpanFiles={citationsSpanFiles}
          annotations={allChatAnnotations}
          wide
          onCitation={onCitation}
        />
      </div>
    </div>
  )
}
