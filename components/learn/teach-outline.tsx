"use client"

/**
 * Shows a Teach session's lesson outline: which sections are done, which one
 * is being taught, and which are still ahead. The list is drawn as a path and
 * used as a side rail on wide screens and inside a popover on narrow ones;
 * the segmented bar sits in the header on every screen. Choosing a section
 * only moves the learner to it; teaching or reteaching one is a choice in its
 * ⋯ menu, so nothing is written without being asked for.
 */

import { useState } from "react"

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  PathConnector,
  PathMarker,
  SegmentedBar,
  pathSegments,
  pathStateLabel,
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
  /** Sections a lesson update is waiting to teach. */
  pending?: readonly TeachPendingSection[]
  /** Disables teaching from the menu while a reply is being written. */
  busy: boolean
  /**
   * The reply each taught section opens, keyed by section id, and whether it
   * has stopped being written: one still being written can't be taught again.
   */
  sectionReplies: ReadonlyMap<string, { id: string; finished: boolean }>
  /** The section the learner is reading, when it isn't the current one. */
  viewingSectionId?: string | null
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
  skim: "Quick",
}

/** Short labels and spoken detail for sections waiting because of new files. */
const UPDATE_LABELS: Record<TeachSectionChange, { label: string; detail: string }> = {
  updated: { label: "Updated", detail: ": new material changes this section" },
  added: { label: "New", detail: ": added from new material" },
}

/**
 * Shows progress through the unit as one segment per section: filled when
 * taught, half filled for the current section, empty when still ahead.
 * Decorative; callers give the progress in text alongside it.
 */
export function TeachProgressBar({
  outline,
  sectionIndex,
  taughtSectionIds,
  plan,
  className,
}: Pick<TeachOutlineProps, "outline" | "sectionIndex" | "taughtSectionIds" | "plan"> & {
  className?: string
}) {
  return (
    <SegmentedBar
      className={className}
      segments={pathSegments(
        outline.sections.map((section, index) => ({
          key: section.id,
          state: sectionState(
            index,
            sectionIndex,
            taughtSectionIds.has(section.id),
            modeOf(plan, section.id)
          ),
        }))
      )}
    />
  )
}

/**
 * Renders the outline as an ordered list of sections joined by a path, each
 * with a ⋯ menu.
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
  pending,
  busy,
  sectionReplies,
  viewingSectionId,
  onOpenSection,
  onJumpToSection,
  onTeachAgain,
}: TeachOutlineProps) {
  // Only one section's menu is open at a time; a click on a section with no
  // reply opens it as well as its ⋯ button.
  const [menuFor, setMenuFor] = useState<string | null>(null)
  return (
    <ol className="space-y-1">
      {outline.sections.map((section, index) => {
        const mode = modeOf(plan, section.id)
        const taught = taughtSectionIds.has(section.id)
        const state = sectionState(index, sectionIndex, taught, mode)
        const waiting = pending?.find((entry) => entry.id === section.id)
        const label = waiting
          ? UPDATE_LABELS[waiting.change].label
          : taught
            ? undefined
            : mode && MODE_LABELS[mode]
        // A section has somewhere to go only once a reply teaches it.
        const reply = sectionReplies.get(section.id)
        const viewing = viewingSectionId === section.id && state !== "current"
        const last = index === outline.sections.length - 1
        return (
          <li key={section.id} className="group relative">
            {/* The path joins each section's marker to the next; taught stretches are filled. */}
            {!last ? (
              <PathConnector
                done={state === "done"}
                className="top-[34px] -bottom-[14px] left-[21.5px]"
              />
            ) : null}
            <div
              className={cn(
                "flex items-start rounded-xl transition-colors hover:bg-muted",
                state === "current" && "bg-brand/10",
                // Lighter than the current section, which stays the stronger mark.
                viewing && "bg-muted/50"
              )}
            >
            <button
              type="button"
              aria-current={state === "current" ? "step" : viewing ? "location" : undefined}
              aria-haspopup={reply ? undefined : "menu"}
              onClick={() =>
                reply ? onOpenSection(index) : setMenuFor(section.id)
              }
              className={cn(
                "flex min-h-11 min-w-0 flex-1 items-start gap-3 rounded-xl py-2.5 pl-3 text-left text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                state === "current" && "text-foreground",
                state === "ahead" && "text-muted-foreground"
              )}
            >
              <PathMarker state={state} number={index + 1} className="mt-0.5" />
              <span className="min-w-0 flex-1 break-words">
                {section.title}
                <span className="sr-only"> ({pathStateLabel(state)})</span>
                {label ? (
                  <span className="ml-2 inline-block rounded-full bg-muted px-2 py-px align-[1px] text-[11px] text-muted-foreground">
                    {label}
                    <span className="sr-only">
                      {waiting
                        ? UPDATE_LABELS[waiting.change].detail
                        : mode === "skip"
                          ? ": the check showed you know this"
                          : ": taught briefly"}
                    </span>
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
            </div>
          </li>
        )
      })}
    </ol>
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
          className="mt-1 mr-1 flex size-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:bg-background hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none data-[state=open]:opacity-100 pointer-coarse:opacity-100"
        >
          <span aria-hidden="true">⋯</span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" aria-label={`Options for ${title}`} className="min-w-56">
        {update ? (
          <DropdownMenuItem disabled={busy} onSelect={onTeach} className="min-h-11">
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
                className="min-h-11 flex-col items-start gap-0"
              >
                {TEACH_REDO_STYLES[style].label}
                <span className="text-xs text-muted-foreground">
                  {TEACH_REDO_STYLES[style].hint}
                </span>
              </DropdownMenuItem>
            ))}
          </>
        ) : (
          <DropdownMenuItem disabled={busy} onSelect={onTeach} className="min-h-11">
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
