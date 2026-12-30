"use client"

/**
 * A lesson's contents, shown under its title: which sections are done, which
 * one is being taught, and which are still ahead. The header's line has a
 * segment per section too, for how much of it has been read. Choosing a
 * section only moves the learner to it; teaching or reteaching one is a choice
 * in its ⋯ menu, so nothing is written without being asked for.
 */

import { BulbIcon, Calculator01Icon, TextAlignLeftIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import { useState } from "react"

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { LessonIcon, MoreIcon, RestartIcon } from "@/components/ui/icon"
import {
  PathMarker,
  pathStateLabel,
  type BarSegment,
  type PathState,
} from "@/components/progress/progress-path"
import {
  TEACH_REDO_STYLES,
  type TeachOutline,
  type TeachRedoStyle,
  type TeachSectionMode,
  type TeachSectionPlan,
} from "@/lib/teach"
import type { TeachPendingSection, TeachSectionChange } from "@/lib/teach-updates"
import { cn } from "@/lib/utils"

/** Outline plus the learner's position and navigation callbacks. */
export type TeachOutlineProps = {
  outline: TeachOutline
  /** Zero-based section being taught; equal to the section count when complete. */
  sectionIndex: number
  /** Sections actually taught; others can be jumped to even if earlier. */
  taughtSectionIds: ReadonlySet<string>
  /** Skip, skim, or teach per section from the pre-check, once agreed. */
  plan?: TeachSectionPlan | null
  /** Sections a shared lesson came without, until the learner starts it. */
  unwritten?: ReadonlySet<string>
  /** Sections a lesson update is waiting to teach. */
  pending?: readonly TeachPendingSection[]
  /** Disables teaching from the menu while a reply is being written. */
  busy: boolean
  /**
   * The reply each taught section opens, keyed by section id, and whether it
   * has stopped being written: one still being written can't be taught again.
   */
  sectionReplies: ReadonlyMap<string, { id: string; finished: boolean }>
  /** Scrolls to a section's reply. */
  onOpenSection: (index: number) => void
  /** Asks the tutor to teach a section with no reply yet, or its update. */
  onJumpToSection: (index: number) => void
  /** Teaches a section again in place of its reply, in the chosen style. */
  onTeachAgain: (messageId: string, style: TeachRedoStyle) => void
}

/**
 * Returns a section's state from the learner's position and taught sections.
 * A section the pre-check showed the learner already knows counts as done.
 */
function sectionState(
  index: number,
  sectionIndex: number,
  taught: boolean,
  mode?: TeachSectionMode
): PathState {
  if (index === sectionIndex) return "current"
  return taught || mode === "skip" ? "done" : "ahead"
}

/** Looks up a section's planned mode, if a plan exists. */
function modeOf(plan: TeachSectionPlan | null | undefined, id: string) {
  return plan?.find((entry) => entry.id === id)?.mode
}

/** Short labels shown beside sections the pre-check changed. */
const MODE_LABELS: Partial<Record<TeachSectionMode, string>> = {
  skip: "Known",
  skim: "Shorter",
}

/** The icon beside each way of teaching a section again. */
const REDO_ICONS: Record<TeachRedoStyle, IconSvgElement> = {
  simpler: BulbIcon,
  example: Calculator01Icon,
  shorter: TextAlignLeftIcon,
}

/** Short labels and spoken detail for sections waiting because of new files. */
const UPDATE_LABELS: Record<TeachSectionChange, { label: string; detail: string }> = {
  updated: { label: "Updated", detail: ": new material changes this section" },
  added: { label: "New", detail: ": added from new material" },
}

/**
 * Gives the header's line one segment per section. A section is there once a
 * reply teaches it, or when it came written in a shared lesson; the page fills
 * it as the learner scrolls through it. One the quick check skipped was never
 * written, so it stays grey.
 * @param received Sections a shared lesson came with, on the page yet or not.
 */
export function sectionSegments({
  outline,
  sectionReplies,
  received = [],
}: Pick<TeachOutlineProps, "outline" | "sectionReplies"> & { received?: readonly string[] }): BarSegment[] {
  return outline.sections.map(({ id, title }) => ({
    key: id,
    title,
    fill: 0,
    there: sectionReplies.has(id) || received.includes(id) ? 1 : 0,
  }))
}

/**
 * Renders the outline as an ordered list of sections, in two columns where
 * there is room, each with a ⋯ menu.
 *
 * Choosing a section with a reply scrolls to it and never writes anything.
 * Choosing one with no reply yet (ahead, skipped by jumping, or known from the
 * pre-check) opens its menu instead, since there is nowhere to go. The menu
 * teaches a section with no reply, teaches a section's update after new
 * files, or teaches a taught section again in place, in one of the redo
 * styles. Its actions are disabled while a reply is being written.
 */
export function TeachOutlineList({
  outline,
  sectionIndex,
  taughtSectionIds,
  plan,
  unwritten,
  pending,
  busy,
  sectionReplies,
  onOpenSection,
  onJumpToSection,
  onTeachAgain,
}: TeachOutlineProps) {
  // Only one section's menu is open at a time; a click on a section with no
  // reply opens it as well as its ⋯ button.
  const [menuFor, setMenuFor] = useState<string | null>(null)
  return (
    <div className="@container">
    <ol aria-label="Contents" className="-mx-2 grid gap-x-6 gap-y-0.5 @xl:grid-cols-2">
      {outline.sections.map((section, index) => {
        const mode = modeOf(plan, section.id)
        const taught = taughtSectionIds.has(section.id)
        const state = sectionState(index, sectionIndex, taught, mode)
        const waiting = pending?.find((entry) => entry.id === section.id)
        const missing = !waiting && Boolean(unwritten?.has(section.id))
        const label = waiting
          ? UPDATE_LABELS[waiting.change].label
          : missing
            ? "Not written yet"
            : taught
              ? undefined
              : mode && MODE_LABELS[mode]
        // A section has somewhere to go only once a reply teaches it.
        const reply = sectionReplies.get(section.id)
        return (
          <li key={section.id} className="group flex items-start rounded-xl transition-colors hover:bg-muted">
            <button
              type="button"
              aria-current={state === "current" ? "step" : undefined}
              aria-haspopup={reply ? undefined : "menu"}
              onClick={() =>
                reply ? onOpenSection(index) : setMenuFor(section.id)
              }
              className={cn(
                "flex min-h-11 min-w-0 flex-1 items-start gap-3 rounded-xl py-2.5 pl-2 text-left text-[17px] leading-snug focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                state === "ahead" && "text-muted-foreground"
              )}
            >
              <PathMarker state={state} number={index + 1} className="-my-px" />
              <span className="min-w-0 flex-1 break-words">
                {section.title}
                <span className="sr-only"> ({pathStateLabel(state)})</span>
                {label ? (
                  <span className={cn("text-[15px] text-muted-foreground", missing ? "block" : "ml-2 inline-block")}>
                    {label}
                    {missing ? null : (
                      <span className="sr-only">
                        {waiting
                          ? UPDATE_LABELS[waiting.change].detail
                          : mode === "skip"
                            ? ": the check showed you know this"
                            : ": taught briefly"}
                      </span>
                    )}
                  </span>
                ) : null}
              </span>
            </button>
            <SectionMenu
              title={section.title}
              open={menuFor === section.id}
              onOpenChange={(open) => setMenuFor(open ? section.id : null)}
              busy={busy}
              reply={waiting ? undefined : reply}
              update={Boolean(waiting)}
              onTeach={() => onJumpToSection(index)}
              onTeachAgain={onTeachAgain}
            />
          </li>
        )
      })}
    </ol>
    </div>
  )
}

/**
 * A section's ⋯ menu. A section waiting on new files offers its update; a
 * taught section offers to be taught again in each redo style; any other
 * section offers to be taught now. The button stays faint until the row is
 * hovered or focused on a pointer screen, and always shows on touch screens.
 *
 * @param props.reply The section's reply, which teaching again replaces. One
 *   still being written keeps its styles disabled until it finishes; one that
 *   stopped part-way can be taught again like a finished one.
 * @param props.update Whether new files changed the section since it was taught.
 */
function SectionMenu({
  title,
  open,
  onOpenChange,
  busy,
  reply,
  update,
  onTeach,
  onTeachAgain,
}: {
  title: string
  open: boolean
  onOpenChange: (open: boolean) => void
  busy: boolean
  reply: { id: string; finished: boolean } | undefined
  update: boolean
  onTeach: () => void
  onTeachAgain: TeachOutlineProps["onTeachAgain"]
}) {
  const unfinished = Boolean(reply && !reply.finished && !busy && !update)
  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Options for ${title}`}
          className="my-1 mr-1 flex size-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:bg-background hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none data-[state=open]:opacity-100 pointer-coarse:opacity-100"
        >
          <MoreIcon aria-hidden="true" className="size-5" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" aria-label={`Options for ${title}`} className="min-w-56">
        {update ? (
          <DropdownMenuItem disabled={busy} onSelect={onTeach}>
            <RestartIcon aria-hidden="true" />
            Teach the update
          </DropdownMenuItem>
        ) : reply ? (
          <>
            <DropdownMenuLabel>Teach again</DropdownMenuLabel>
            {(Object.keys(TEACH_REDO_STYLES) as TeachRedoStyle[]).map((style) => (
              <DropdownMenuItem
                key={style}
                disabled={busy || !reply.finished}
                onSelect={() => onTeachAgain(reply.id, style)}
              >
                <HugeiconsIcon icon={REDO_ICONS[style]} aria-hidden="true" />
                <span>
                  {TEACH_REDO_STYLES[style].label}
                  <span className="block text-xs text-muted-foreground">
                    {TEACH_REDO_STYLES[style].hint}
                  </span>
                </span>
              </DropdownMenuItem>
            ))}
          </>
        ) : (
          <DropdownMenuItem disabled={busy} onSelect={onTeach}>
            <LessonIcon aria-hidden="true" />
            Teach this section
          </DropdownMenuItem>
        )}
        {busy ? (
          <p className="px-2 py-1.5 text-xs text-muted-foreground">
            Available once the current reply finishes.
          </p>
        ) : unfinished ? (
          <p className="px-2 py-1.5 text-xs text-muted-foreground">
            Available once this section&apos;s reply finishes.
          </p>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
