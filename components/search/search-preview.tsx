"use client"

/**
 * The preview search shows for the result that is chosen: what it is, a way to
 * open it, and the thing itself with the words searched for lit up. It is the
 * right side of the search box on a computer and a sheet over it on a phone.
 */

import Link from "next/link"
import { Component, useEffect, useRef, type ReactNode, type RefObject } from "react"

import { BlitzLogo } from "@/components/blitz-logo"
import { useIconsShown } from "@/components/projects/icon-visibility"
import { ProjectIcon } from "@/components/projects/project-icon"
import { FilePreview } from "@/components/search/file-preview"
import { RecordingPreview } from "@/components/search/recording-preview"
import {
  AskPreview,
  CardPreview,
  ChatPreview,
  ExamPreview,
  GuidePreview,
  LabPreview,
  LessonPreview,
  PreviewNote,
  ProjectPreview,
  QuestionPreview,
  SectionPreview,
  SettingPreview,
} from "@/components/search/search-previews"
import type { Catalogue } from "@/components/search/use-search"
import { Button } from "@/components/ui/button"
import { findRanges, lightUp, scrollTopFor } from "@/lib/client/find-text"
import { resultHref, resultKind } from "@/lib/search-entries"
import { wordsMatcher, type SearchEntry, type SearchQuery } from "@/lib/search"
import type { SearchAsk } from "@/lib/search-ask"

/** How soon after a preview changes its words are lit again, in milliseconds. */
const LIGHT_AFTER_MS = 40

/** Shows a line instead of a preview that can't be drawn, so search itself stays up. */
class PreviewBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  /** Notes that something in the preview failed. */
  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true }
  }

  /** Draws the preview, or the line in its place. */
  render(): ReactNode {
    return this.state.failed ? (
      <PreviewNote>This couldn’t be shown here. Open it to see it.</PreviewNote>
    ) : (
      this.props.children
    )
  }
}

/**
 * Lights up the words searched for in a preview, however late its parts
 * arrive, and brings the first of them near the top. Once the learner has
 * scrolled, it stays where they put it.
 *
 * @param key - Changes with the result, to start again from the top.
 */
function useLitWords(bodyRef: RefObject<HTMLDivElement | null>, terms: readonly string[], key: string): void {
  useEffect(() => {
    const body = bodyRef.current
    const matcher = wordsMatcher(terms)
    if (!body) return
    body.scrollTop = 0
    if (!matcher) return
    let clear = (): void => undefined
    let moved = false
    let timer = 0
    /** Finds the words again and lights them. */
    function light(): void {
      timer = 0
      clear()
      const ranges = findRanges(body!, matcher!)
      clear = lightUp("found", ranges)
      const first = ranges[0]
      if (!first || moved) return
      const top = first.getBoundingClientRect().top - body!.getBoundingClientRect().top
      if (body!.scrollTop || top > body!.clientHeight * 0.6) body!.scrollTop = scrollTopFor(first, body!)
    }
    /** Lights them again shortly, once for any number of changes. */
    const later = (): void => {
      timer ||= window.setTimeout(light, LIGHT_AFTER_MS)
    }
    /** Leaves the preview where the learner has put it. */
    const stay = (): void => {
      moved = true
    }
    light()
    const observer = new MutationObserver((changes) => {
      // A player's clock changes all the time, and has no words in it.
      const isRead = ({ target }: MutationRecord): boolean =>
        !(target instanceof Element ? target : target.parentElement)?.closest("[data-find-skip]")
      if (changes.some(isRead)) later()
    })
    observer.observe(body, { childList: true, characterData: true, subtree: true })
    const gestures = ["wheel", "touchmove", "pointerdown", "keydown"] as const
    for (const gesture of gestures) body.addEventListener(gesture, stay, { passive: true })
    return () => {
      observer.disconnect()
      window.clearTimeout(timer)
      for (const gesture of gestures) body.removeEventListener(gesture, stay)
      clear()
    }
  }, [bodyRef, terms, key])
}

/** No words to light, for something listed only because it was used last. */
const NO_TERMS: readonly string[] = []

/** The heading over a preview, with its one button, and the scrolling part under it. */
function PreviewFrame({
  title,
  detail,
  lead,
  action,
  terms = NO_TERMS,
  id,
  children,
}: {
  title: string
  detail?: string
  lead?: ReactNode
  action: ReactNode
  terms?: readonly string[]
  /** Identifies what is shown. */
  id: string
  children: ReactNode
}) {
  const bodyRef = useRef<HTMLDivElement>(null)
  useLitWords(bodyRef, terms, id)
  return (
    <>
      <header className="flex min-h-16 shrink-0 items-center gap-3 border-b border-border py-2 pr-4 pl-5 md:pl-7">
        {lead}
        <div className="min-w-0 flex-1">
          <p className="truncate text-base font-semibold">{title}</p>
          {detail ? <p className="truncate text-sm text-muted-foreground">{detail}</p> : null}
        </div>
        {action}
      </header>
      <div
        ref={bodyRef}
        data-search-preview=""
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-7 text-[17px] md:px-7"
      >
        <div className="mx-auto max-w-160">
          <PreviewBoundary key={id}>{children}</PreviewBoundary>
        </div>
      </div>
    </>
  )
}

/** Draws the preview made for a result's kind. */
function PreviewBody({
  entry: { target, title, projectId = "" },
  query,
  catalogue,
  onLeave,
}: {
  entry: SearchEntry
  query: SearchQuery
  catalogue: Catalogue
  onLeave: () => void
}) {
  const project = catalogue.projects.get(projectId)
  switch (target.type) {
    case "project":
      return <ProjectPreview project={project} onLeave={onLeave} />
    case "lesson":
      return <LessonPreview project={project} unitId={target.unitId} onLeave={onLeave} />
    case "section":
      return <SectionPreview unitId={target.unitId} sectionId={target.sectionId} title={title} />
    case "file":
      return (
        <FilePreview projectId={projectId} sourceId={target.sourceId} parts={target.parts} terms={query.terms} />
      )
    case "card":
      return <CardPreview card={target.card} />
    case "question":
      return <QuestionPreview question={target.question} />
    case "exam":
      return <ExamPreview paperId={target.paperId} />
    case "lab":
      return <LabPreview project={project} labId={target.labId} />
    case "recording":
      return <RecordingPreview projectId={projectId} audioId={target.audioId} seconds={target.seconds} />
    case "chat":
      return <ChatPreview chatId={target.chatId} messageId={target.messageId} />
    case "setting":
      return <SettingPreview id={target.id} app={catalogue.app} />
    case "guide":
      return <GuidePreview id={target.id} app={catalogue.app} />
  }
}

/**
 * Shows a result with a way to open it.
 * @param onLeave - Called when following a link closes search.
 */
export function ResultPreview({
  entry,
  query,
  catalogue,
  onLeave,
}: {
  entry: SearchEntry
  query: SearchQuery
  catalogue: Catalogue
  onLeave: () => void
}) {
  const icons = useIconsShown("projects")
  const kind = resultKind(entry)
  const project = catalogue.projects.get(entry.projectId ?? "")?.project
  // A card or question is its own title, so what it is and where go in the heading.
  const named = entry.kind === "card" || entry.kind === "question"
  return (
    <PreviewFrame
      id={entry.key}
      title={named ? kind : entry.title}
      detail={named ? entry.where : [kind, entry.where].filter(Boolean).join(" · ")}
      lead={
        entry.target.type === "project" && project && icons ? <ProjectIcon project={project} size="md" /> : undefined
      }
      terms={entry.target.type === "setting" ? NO_TERMS : query.terms}
      action={
        <Button asChild variant="brand" size="pill-sm" className="shrink-0">
          <Link href={resultHref(entry, query)} onClick={onLeave}>
            Open
          </Link>
        </Button>
      }
    >
      <PreviewBody entry={entry} query={query} catalogue={catalogue} onLeave={onLeave} />
    </PreviewFrame>
  )
}

/** Shows the message asking would send, with a button that sends it. */
export function AskBlitzPreview({ ask, where, onAsk }: { ask: SearchAsk; where?: string; onAsk: () => void }) {
  return (
    <PreviewFrame
      id="ask"
      title="Ask Blitz"
      detail={where}
      lead={<BlitzLogo size={24} className="shrink-0" />}
      action={
        <Button type="button" variant="brand" size="pill-sm" className="shrink-0" onClick={onAsk}>
          Ask
        </Button>
      }
    >
      <AskPreview ask={ask} />
    </PreviewFrame>
  )
}
