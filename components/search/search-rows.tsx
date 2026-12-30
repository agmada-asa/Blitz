"use client"

/** One line of the search results: something found, or the offer to ask Blitz instead. */

import { Chat01Icon, HeadphonesIcon, Settings02Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import type { ReactNode } from "react"

import { BlitzLogo } from "@/components/blitz-logo"
import { CardsIcon, FileIcon, FolderIcon, LabsIcon, LessonIcon, PracticeIcon } from "@/components/ui/icon"
import { markText, passageAround, type SearchKind, type SearchResult } from "@/lib/search"
import { resultKind, resultTitle } from "@/lib/search-entries"
import { cn } from "@/lib/utils"

/** The picture for each kind, the same as the app uses for it elsewhere. */
const ICONS: Record<SearchKind, ReactNode> = {
  lesson: <LessonIcon />,
  chat: <HugeiconsIcon icon={Chat01Icon} strokeWidth={1.8} />,
  file: <FileIcon />,
  card: <CardsIcon />,
  question: <PracticeIcon />,
  exam: <PracticeIcon />,
  recording: <HugeiconsIcon icon={HeadphonesIcon} strokeWidth={1.8} />,
  lab: <LabsIcon />,
  project: <FolderIcon />,
  setting: <HugeiconsIcon icon={Settings02Icon} strokeWidth={1.8} />,
  guide: <LessonIcon />,
}

/** Text with the words searched for made bold. */
function Marked({ text, terms }: { text: string; terms: readonly string[] }) {
  return markText(text, terms).map(({ text: part, hit }, index) =>
    hit ? (
      <mark key={index} className="bg-transparent font-semibold text-foreground">
        {part}
      </mark>
    ) : (
      part
    )
  )
}

/** What a row does when it is pressed, and whether it is the chosen one. */
type RowProps = { id: string; selected: boolean; onPress: () => void }

/** The row's own frame. Pressing it leaves the keyboard in the field. */
function Row({ id, selected, onPress, className, children }: RowProps & { className?: string; children: ReactNode }) {
  return (
    <div
      id={id}
      role="option"
      aria-selected={selected}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onPress}
      className={cn(
        "flex min-h-13 cursor-pointer scroll-my-1.5 items-center gap-3 rounded-xl px-3 py-1.5 active:bg-muted",
        // A phone opens what is pressed, so nothing there is chosen first.
        selected ? "md:bg-muted" : "md:hover:bg-muted/50",
        className
      )}
    >
      {children}
    </div>
  )
}

/** Something found. */
export function ResultRow({
  result: { entry, inTitle },
  recent,
  terms,
  ...row
}: RowProps & { result: SearchResult; recent: boolean; terms: readonly string[] }) {
  const { target, text } = entry
  // A section or file says more by the words that matched in it than by where it is.
  const inside = target.type === "section" || Boolean(entry.found?.length)
  const showsText = !recent && terms.length > 0 && text && target.type !== "lab" && (!inTitle || inside)
  const passage = showsText ? passageAround(text, terms) : ""
  return (
    <Row {...row}>
      <span aria-hidden="true" className="shrink-0 text-muted-foreground [&_svg]:size-4.5">
        {ICONS[entry.kind]}
      </span>
      <span className="min-w-0 flex-1">
        <span title={resultTitle(entry)} className="block truncate text-[15px] leading-5">
          <Marked text={resultTitle(entry)} terms={recent ? [] : terms} />
        </span>
        <span className="block truncate text-[13px] leading-[1.125rem] text-muted-foreground">
          {resultKind(entry)}
          {passage ? (
            <>
              {" · "}
              <Marked text={passage} terms={terms} />
            </>
          ) : entry.where ? (
            ` · ${entry.where}`
          ) : null}
        </span>
      </span>
    </Row>
  )
}

/** The offer to ask Blitz, first in the list. */
export function AskRow({
  text,
  question,
  where,
  shortcut,
  ...row
}: RowProps & {
  text: string
  /** Whether what was typed is a question as it stands. */
  question: boolean
  /** The project it would be asked in. */
  where?: string
  /** The keys that ask from anywhere in the list. */
  shortcut: string
}) {
  return (
    <Row {...row}>
      <BlitzLogo size={18} className="shrink-0" />
      <span className="min-w-0 flex-1 truncate text-[15px]">
        {question ? "Ask Blitz: " : "Ask Blitz about "}
        <span className="font-medium">{text}</span>
        {where ? (
          <>
            {" in "}
            <span className="font-medium">{where}</span>
          </>
        ) : null}
      </span>
      <kbd className="shrink-0 font-sans text-sm text-muted-foreground max-md:hidden">{shortcut}</kbd>
    </Row>
  )
}
