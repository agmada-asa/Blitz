/**
 * Owns the rules for updating a Teach lesson when new files reach its unit:
 * which sources the lesson has not seen, how a revised outline is merged into
 * the one the learner is part way through, and what `Next section` teaches
 * afterwards.
 *
 * A lesson is a live conversation, so nothing here rewrites what was taught.
 * Every existing section keeps its id, progress and earlier replies; a section
 * the new files change is queued to be taught again, and a section they add is
 * queued to be taught for the first time. Dependency-free (types aside) so
 * Convex, the server route, the Teach screen and tests all share one set of
 * rules.
 */

import { NEXT_SECTION } from "./teach-focus.ts"
import {
  MAX_SECTION_CONCEPTS,
  MAX_UPDATED_TEACH_SECTIONS,
} from "./teach-limits.ts"
import {
  parseTeachSectionMarker,
  TEACH_QUICK_REPLIES,
  type TeachOutline,
  type TeachSection,
  type TeachSectionMarker,
  type TeachSectionMode,
  type TeachSectionPlan,
} from "./teach.ts"

/**
 * How long a running update holds its lesson. Longer than the provider's own
 * timeout, so only an update whose server died outlives it.
 */
export const TEACH_UPDATE_LEASE_MS = 10 * 60 * 1_000

/** Update records kept on a lesson; older ones lose only their divider. */
export const MAX_TEACH_UPDATE_RECORDS = 20

/** How the new files changed a section. */
export type TeachSectionChange = "updated" | "added"

/** A section waiting to be taught because of an update. */
export type TeachPendingSection = {
  id: string
  change: TeachSectionChange
  /** What the new files change, passed to the tutor when it teaches the section. */
  note: string
}

/** One finished update, shown as a divider where it happened in the lesson. */
export type TeachUpdateRecord = {
  at: number
  filenames: string[]
  summary: string
  sections: Array<{ id: string; change: TeachSectionChange }>
}

/** An update in progress, or the one that last failed. */
export type TeachUpdateRun = {
  status: "running" | "failed"
  startedAt: number
  sourceIds: string[]
  error?: string
}

/** The source facts needed to tell whether a lesson has seen a file. */
export type TeachUpdateSource = {
  id: string
  filename: string
  status: string
  hasText: boolean
  unsupported: boolean
  createdAt: number
}

/** One section of the analysis the model returns, in its proposed order. */
export type TeachUpdateReplySection = {
  /** The existing section's id; empty for an added section. */
  id: string
  title: string
  concepts: string[]
  change: "unchanged" | TeachSectionChange
  note: string
}

/** The model's validated analysis of how new files change an outline. */
export type TeachUpdateReply = {
  summary: string
  sections: TeachUpdateReplySection[]
}

/** The lesson state an update is merged into. */
export type TeachUpdateState = {
  outline: TeachOutline
  plan?: TeachSectionPlan
  /** Zero-based current section; the section count once the unit is complete. */
  sectionIndex: number
  taughtSectionIds: string[]
  pending: TeachPendingSection[]
  /** Updates already applied, so an added section's id stays unique. */
  updateCount: number
}

/** The lesson state after merging an update. */
export type TeachUpdateResult = {
  outline: TeachOutline
  plan?: TeachSectionPlan
  sectionIndex: number
  pending: TeachPendingSection[]
  sections: TeachUpdateRecord["sections"]
  /** Added sections that did not fit under the outline's limit. */
  dropped: number
}

/** What a `Next section` turn should teach once a lesson has been updated. */
export type TeachNextTarget =
  | {
      kind: "section"
      index: number
      section: TeachSection
      pending?: TeachPendingSection
    }
  | { kind: "done" }

/** A reply's section marker, as read from a saved message. */
export type TeachReplyMarker = {
  id: string
  createdAt: number
  /** Section id the reply teaches, or undefined for any other reply. */
  sectionId?: string
  /** True for the end-of-unit recap. */
  done?: boolean
  /**
   * True for a reply that teaches an earlier section again in its place. It
   * counts the section as taught but leaves the learner where they were.
   */
  inPlace?: boolean
}

/** `Skip the check` as it is compared, which asks for the first section. */
const SKIP_CHECK = TEACH_QUICK_REPLIES.skipPrecheck.toLowerCase()

/** Longest note kept for one changed section. */
const MAX_NOTE = 500

/**
 * Returns the unit's readable files the lesson has not seen yet.
 *
 * Lessons planned before updates existed have no record of what they covered,
 * so the session's own start date stands in: anything older was in its first
 * prompt. Files still being read, unreadable, or without text are not offered
 * until they can actually change the lesson.
 *
 * @param coveredSourceIds Sources the lesson's outline reflects, when recorded.
 * @param startedAt When the Teach session was created.
 * @param sources The unit's sources.
 * @returns The new sources, oldest first.
 */
export function teachNewSources<T extends TeachUpdateSource>(
  coveredSourceIds: readonly string[] | undefined,
  startedAt: number,
  sources: readonly T[]
): T[] {
  const covered = coveredSourceIds ? new Set(coveredSourceIds) : undefined
  return sources
    .filter((source) => {
      if (source.status !== "ready" || !source.hasText || source.unsupported)
        return false
      return covered ? !covered.has(source.id) : source.createdAt > startedAt
    })
    .sort((a, b) => a.createdAt - b.createdAt)
}

/**
 * Returns whether an update currently holds its lesson. An update whose server
 * stopped is released by its lease, so the learner can try again.
 *
 * @param run The lesson's latest update run, if any.
 * @param now The caller's clock; queries cannot read a live one.
 */
export function isTeachUpdateRunning(
  run: Pick<TeachUpdateRun, "status" | "startedAt"> | null | undefined,
  now: number
): boolean {
  return run?.status === "running" && run.startedAt > now - TEACH_UPDATE_LEASE_MS
}

/** Keeps a section's valid, distinct concept names, up to the section limit. */
function cleanConcepts(names: readonly string[]): string[] {
  const seen = new Set<string>()
  const kept: string[] = []
  for (const entry of names) {
    const name = entry.replace(/\s+/g, " ").trim().slice(0, 80)
    if (!name || seen.has(name.toLowerCase())) continue
    seen.add(name.toLowerCase())
    kept.push(name)
    if (kept.length >= MAX_SECTION_CONCEPTS) break
  }
  return kept
}

/** Bounds a model-written note to one short line. */
function cleanNote(note: string): string {
  return note.replace(/\s+/g, " ").trim().slice(0, MAX_NOTE)
}

/** Compares titles the way a learner would, ignoring case and spacing. */
function titleKey(title: string): string {
  return title.replace(/\s+/g, " ").trim().toLowerCase()
}

/**
 * Merges the model's analysis into the lesson, keeping everything the learner
 * has done.
 *
 * The reply is only trusted for what it can add. Every existing section stays,
 * in its existing order, even when the reply leaves it out; a taught section
 * keeps its title and only gains concepts, so earlier replies still read
 * correctly. Added sections go after the existing section they followed in the
 * reply. Sections already taught that the files change are queued again.
 *
 * @param state The lesson as it stands.
 * @param reply The validated analysis.
 * @returns The new lesson state, with the changes made and anything dropped.
 */
export function mergeTeachUpdate(
  state: TeachUpdateState,
  reply: TeachUpdateReply
): TeachUpdateResult {
  const existing = new Map(state.outline.sections.map((section) => [section.id, section]))
  const byTitle = new Map(
    state.outline.sections.map((section) => [titleKey(section.title), section.id])
  )
  const taught = new Set(state.taughtSectionIds)
  const changed = new Map<string, TeachUpdateReplySection>()
  /** Added sections, keyed by the existing section they come after. */
  const addedAfter = new Map<string | null, TeachUpdateReplySection[]>()
  const addedTitles = new Set<string>()
  let anchor: string | null = null
  let added = 0
  let dropped = 0
  const room = Math.max(0, MAX_UPDATED_TEACH_SECTIONS - state.outline.sections.length)

  for (const entry of reply.sections) {
    // A wrong id with a known title is still that section, not a new topic.
    const id = existing.has(entry.id) ? entry.id : byTitle.get(titleKey(entry.title))
    if (id && !changed.has(id)) {
      changed.set(id, entry)
      anchor = id
      continue
    }
    if (id || entry.change !== "added") continue
    const key = titleKey(entry.title)
    if (!key || addedTitles.has(key)) continue
    addedTitles.add(key)
    if (added >= room) {
      dropped += 1
      continue
    }
    added += 1
    addedAfter.set(anchor, [...(addedAfter.get(anchor) ?? []), entry])
  }

  const sections: TeachSection[] = []
  const pending = new Map<string, TeachPendingSection>()
  // Sections still waiting from an earlier update keep their place in the queue.
  for (const entry of state.pending)
    if (existing.has(entry.id)) pending.set(entry.id, entry)
  const record: TeachUpdateRecord["sections"] = []
  let nextId = 1

  /** Appends the sections added after `after`, giving each a fresh id. */
  const appendAdded = (after: string | null) => {
    for (const entry of addedAfter.get(after) ?? []) {
      const id = `u${state.updateCount + 1}n${nextId++}`
      const concepts = cleanConcepts(entry.concepts)
      sections.push({
        id,
        title: entry.title.replace(/\s+/g, " ").trim().slice(0, 160),
        ...(concepts.length ? { concepts } : {}),
      })
      pending.set(id, { id, change: "added", note: cleanNote(entry.note) })
      record.push({ id, change: "added" })
    }
  }

  appendAdded(null)
  for (const [position, section] of state.outline.sections.entries()) {
    const entry = changed.get(section.id)
    if (entry?.change !== "updated") sections.push(section)
    else {
      const wasTaught = taught.has(section.id)
      const concepts = cleanConcepts(
        wasTaught ? [...(section.concepts ?? []), ...entry.concepts] : entry.concepts
      )
      sections.push({
        ...section,
        // A title can only change before the learner has seen it.
        title: wasTaught
          ? section.title
          : entry.title.replace(/\s+/g, " ").trim().slice(0, 160) || section.title,
        ...(concepts.length ? { concepts } : {}),
      })
      // A section still ahead teaches the new material when it is reached; one
      // already passed, even untaught after a jump or a skip, has to be queued.
      if (wasTaught || position < state.sectionIndex || pending.has(section.id))
        pending.set(section.id, {
          id: section.id,
          change: pending.get(section.id)?.change ?? "updated",
          // A second update adds to what the section is still waiting to cover.
          note: cleanNote(`${pending.get(section.id)?.note ?? ""} ${entry.note}`),
        })
      record.push({ id: section.id, change: "updated" })
    }
    appendAdded(section.id)
  }

  const previousLength = state.outline.sections.length
  let sectionIndex: number
  if (state.sectionIndex >= previousLength)
    // A finished unit stays finished only when there is nothing new to teach;
    // otherwise it rests on its last section so `Next section` carries on.
    sectionIndex =
      pending.size || added
        ? sections.findIndex(
            (section) =>
              section.id === state.outline.sections[previousLength - 1].id
          )
        : sections.length
  else
    sectionIndex = sections.findIndex(
      (section) => section.id === state.outline.sections[state.sectionIndex].id
    )

  return {
    outline: { title: state.outline.title, sections },
    ...(state.plan
      ? { plan: mergePlan(state.plan, sections, changed) }
      : {}),
    sectionIndex,
    pending: sections.flatMap((section) => {
      const entry = pending.get(section.id)
      return entry ? [entry] : []
    }),
    sections: record,
    dropped,
  }
}

/**
 * Carries the pre-check plan across the new outline. Added sections are taught.
 * A section the check marked as known but the files changed is at least skimmed,
 * because the learner has not shown they know the new part.
 */
function mergePlan(
  plan: TeachSectionPlan,
  sections: TeachSection[],
  changed: ReadonlyMap<string, TeachUpdateReplySection>
): TeachSectionPlan {
  const modes = new Map(plan.map((entry) => [entry.id, entry.mode]))
  return sections.map((section) => {
    const mode: TeachSectionMode = modes.get(section.id) ?? "teach"
    return {
      id: section.id,
      mode:
        mode === "skip" && changed.get(section.id)?.change === "updated"
          ? "skim"
          : mode,
    }
  })
}

/**
 * Chooses what `Next section` teaches in a lesson that has been updated.
 *
 * Sections the files changed come first, along with added sections the learner
 * has already gone past. Then the lesson carries on from where it was with the
 * next section not yet taught, skipping any the pre-check marked as known.
 *
 * @param state The lesson's outline, plan, progress and queue.
 * @returns The section to teach, or `done` when only the recap is left.
 */
export function nextTeachTarget(state: {
  outline: TeachOutline
  plan?: TeachSectionPlan | null
  taughtSectionIds: ReadonlySet<string>
  pending: readonly TeachPendingSection[]
  sectionIndex: number
}): TeachNextTarget {
  const pending = new Map(state.pending.map((entry) => [entry.id, entry]))
  const overdue = state.outline.sections.findIndex((section, index) => {
    const entry = pending.get(section.id)
    return entry && (entry.change === "updated" || index <= state.sectionIndex)
  })
  if (overdue >= 0) {
    const section = state.outline.sections[overdue]
    return { kind: "section", index: overdue, section, pending: pending.get(section.id) }
  }
  const modes = new Map(state.plan?.map((entry) => [entry.id, entry.mode]))
  // Until something is taught, the learner is at the section, not past it. A
  // lesson opened by a question has an outline and nothing taught yet.
  const firstAhead = state.taughtSectionIds.size ? state.sectionIndex + 1 : state.sectionIndex
  const ahead = state.outline.sections.findIndex(
    (section, index) =>
      index >= firstAhead &&
      !state.taughtSectionIds.has(section.id) &&
      modes.get(section.id) !== "skip"
  )
  if (ahead < 0) return { kind: "done" }
  const section = state.outline.sections[ahead]
  return { kind: "section", index: ahead, section, pending: pending.get(section.id) }
}

/**
 * Words the instruction for teaching one section: in full, or briefly when the
 * pre-check plan marks it as skim, plus what changed when an update queued it.
 */
function sectionInstruction(
  index: number,
  target: Extract<TeachNextTarget, { kind: "section" }>,
  mode: TeachSectionMode | undefined
): string {
  const { section, pending } = target
  const opening = `Teach section ${index + 1}: ${section.title}. Begin with a section block for ${section.id} and follow the protocol.`
  if (pending?.change === "updated")
    return `${opening} New course material changed this section. What changed, according to Blitz's analysis of the new files: ${pending.note || "see the new material."} Teach the section as it now stands from all the material. If you have already taught it, go through what is new or different properly and keep what the learner already saw brief. Write new quiz questions.`
  if (pending?.change === "added")
    return `${opening} This section was added because of new course material: ${pending.note || "see the new material."} Teach it in full.`
  if (mode === "skim")
    return `${opening} The plan marks it as skim: the learner partly knows it, so cover only what is new to them, in 150 to 300 words, then its quiz.`
  return `${opening} Teach it in full.`
}

/**
 * What `Next section` asks for once every section is covered. It names no
 * conditions such as "if the lesson was updated": small models narrate those
 * back ("No new course material came in"). Material from an update is already
 * part of the lesson the recap covers.
 */
const RECAP_INSTRUCTION =
  "Every section is now covered. Send the ```section block with body done, the short recap of the unit's key ideas, and the final mixed quiz."

/**
 * Restates what a `Next section` reply was asked, from the section its reply
 * opened, so a redo teaches that section again rather than the one after it.
 *
 * @param request The learner's message the reply answered.
 * @param marker The replaced reply's section marker.
 * @param outline The lesson's outline.
 * @param plan The pre-check plan, for whether the section is skimmed.
 * @returns The instruction to redo, or undefined to resend the request as it was.
 */
export function teachRedoRequest(
  request: string,
  marker: TeachSectionMarker | undefined,
  outline: TeachOutline | undefined,
  plan: TeachSectionPlan | null | undefined
): string | undefined {
  if (request.trim().toLowerCase() !== NEXT_SECTION || !marker || !outline) return undefined
  if (marker.kind === "done") return RECAP_INSTRUCTION
  const index = outline.sections.findIndex((section) => section.id === marker.id)
  if (index < 0) return undefined
  const section = outline.sections[index]
  return sectionInstruction(
    index,
    { kind: "section", index, section },
    plan?.find((entry) => entry.id === section.id)?.mode
  )
}

/**
 * Asks the tutor to teach an earlier section again, for a redo that replaces
 * that section's reply where it stands in the lesson. The tutor writes it as a
 * fresh turn at the end of its thread, so it still knows everything taught
 * since; Blitz then shows it in the old reply's place.
 *
 * @param sectionId The section the replaced reply taught.
 * @param outline The lesson's outline.
 * @param plan The pre-check plan, for whether the section is skimmed.
 * @returns The learner-facing request to store and the instruction for the
 *   tutor, or undefined when the section is not in the outline.
 */
export function teachSectionAgainRequest(
  sectionId: string,
  outline: TeachOutline,
  plan: TeachSectionPlan | null | undefined
): { request: string; instruction: string } | undefined {
  const index = outline.sections.findIndex((section) => section.id === sectionId)
  if (index < 0) return undefined
  const section = outline.sections[index]
  const opening = sectionInstruction(
    index,
    { kind: "section", index, section },
    plan?.find((entry) => entry.id === section.id)?.mode
  )
  return {
    request: `Teach section ${index + 1} again: ${section.title}`,
    instruction: `${opening} The learner has already read your earlier version of this section and wants it taught again; this version replaces it where it sits in the lesson. Don't refer to the earlier version or to sections that come after it, and don't move the lesson on: the learner returns to where they were afterwards.`,
  }
}

/**
 * Turns `Next section` into an explicit instruction once the lesson has an
 * outline. Blitz walks the outline itself, passing over sections the pre-check
 * plan marks as skip and asking for a shorter section where it says skim, so
 * the tutor never has to work out which section comes next. After an update,
 * changed sections come first.
 *
 * @param message The learner's message for this turn.
 * @param state The lesson's outline, plan, progress and queue.
 * @returns The message to send the tutor, with the section it teaches when
 *   there is one, or undefined to send the learner's message unchanged.
 */
export function teachTurnInstruction(
  message: string,
  state: Parameters<typeof nextTeachTarget>[0]
): { message: string; focus?: string } | undefined {
  const trimmed = message.trim()
  const modes = new Map(state.plan?.map((entry) => [entry.id, entry.mode]))
  // A redone recap arrives as the recap instruction itself.
  if (trimmed === RECAP_INSTRUCTION)
    return { message: RECAP_INSTRUCTION, focus: state.outline.title }
  if (trimmed.toLowerCase() === NEXT_SECTION) {
    const target = nextTeachTarget(state)
    if (target.kind === "done")
      return {
        message: RECAP_INSTRUCTION,
        // The recap covers the whole unit, not the section after the last one.
        focus: state.outline.title,
      }
    return {
      message: sectionInstruction(target.index, target, modes.get(target.section.id)),
      focus: target.section.title,
    }
  }
  const jump = /^Teach section (\d+):/i.exec(trimmed)
  if (!jump) return undefined
  const index = Number(jump[1]) - 1
  const section = state.outline.sections[index]
  const pending = section && state.pending.find((entry) => entry.id === section.id)
  if (!section || !pending) return undefined
  return {
    message: sectionInstruction(index, { kind: "section", index, section, pending }, modes.get(section.id)),
    focus: section.title,
  }
}

/**
 * Chooses which written section of a shared lesson answers a message, so it can
 * be shown at once instead of being written again.
 *
 * It follows the same rules as `teachTurnInstruction`. Nothing is chosen for a
 * section the lesson came without, one that new files changed, one already
 * taught (asking again means wanting it explained differently), or a question.
 *
 * @param message The learner's message.
 * @param state The lesson's outline, plan, progress and queue.
 * @param received The sections the lesson came with, and `done` for its recap.
 * @param writtenHere Sections taught here that the lesson came without. The
 *   sender's recap doesn't cover those, so it isn't used once there are any.
 * @returns The section's ID, `done` for the recap, or undefined when the tutor has to reply.
 */
export function receivedTeachTarget(
  message: string,
  state: Parameters<typeof nextTeachTarget>[0],
  received: ReadonlySet<string>,
  writtenHere: boolean
): string | undefined {
  const asked = message.trim().toLowerCase()
  const jump = /^teach section (\d+):/.exec(asked)
  let target: TeachNextTarget
  if (asked === NEXT_SECTION) target = nextTeachTarget(state)
  else if (jump || asked === SKIP_CHECK) {
    const index = jump ? Number(jump[1]) - 1 : 0
    const section = state.outline.sections[index]
    if (!section) return undefined
    const pending = state.pending.find((entry) => entry.id === section.id)
    target = { kind: "section", index, section, ...(pending ? { pending } : {}) }
  } else return undefined
  if (target.kind === "done") return received.has("done") && !writtenHere ? "done" : undefined
  const { section, pending } = target
  return !pending && received.has(section.id) && !state.taughtSectionIds.has(section.id) ? section.id : undefined
}

/**
 * Follows a lesson's position through its saved replies. Markers written before
 * the latest update describe the old outline's position, so they count as taught
 * but no longer move the learner; the update already placed them. A section
 * taught again in place counts as taught without moving the learner either.
 *
 * @param state The saved position, the update time and the outline's length.
 * @param markers Each reply's section marker, in order.
 * @returns The position to show, the sections taught, and what is still queued.
 */
export function followTeachReplies(
  state: {
    sectionIndex: number
    taughtSectionIds: readonly string[]
    pending: readonly TeachPendingSection[]
    lastUpdateAt: number
    sections: readonly { id: string }[]
  },
  markers: readonly TeachReplyMarker[]
): {
  sectionIndex: number
  taughtSectionIds: Set<string>
  pending: TeachPendingSection[]
} {
  const taught = new Set(state.taughtSectionIds)
  let sectionIndex = state.sectionIndex
  const taughtSince = new Set<string>()
  for (const marker of markers) {
    if (marker.done && !marker.inPlace && marker.createdAt > state.lastUpdateAt)
      sectionIndex = state.sections.length
    if (!marker.sectionId) continue
    const found = state.sections.findIndex((section) => section.id === marker.sectionId)
    if (found < 0) continue
    taught.add(marker.sectionId)
    if (marker.createdAt <= state.lastUpdateAt) continue
    if (!marker.inPlace) sectionIndex = found
    taughtSince.add(marker.sectionId)
  }
  return {
    sectionIndex,
    taughtSectionIds: taught,
    pending: state.pending.filter((entry) => !taughtSince.has(entry.id)),
  }
}

/** The fields `replacesCountedReply` reads from a saved message. */
export type TeachCountedMessage = {
  id: string
  status: string
  createdAt: number
  content: string
  replacesMessageId: string | null
  /** The section a "teach again" asked for, or null for any other reply. */
  redoSectionId: string | null
}

/**
 * Whether a reply's section was counted when it was recorded: a redo that
 * taught another section than the one asked for (or none) counts for nothing.
 */
function countsItsSection(message: TeachCountedMessage): boolean {
  if (!message.redoSectionId) return true
  const marker = parseTeachSectionMarker(message.content)
  return marker?.kind === "section" && marker.id === message.redoSectionId
}

/**
 * Whether a section taught again in place stands in for a reply that already
 * moved the learner, so it marks the section taught without moving them. A
 * slot has moved the learner once any finished reply in it was counted: the
 * original, or an earlier replacement that taught the section it was asked
 * for. Only replies written before this one count, so the answer never
 * changes after the fact, and the server (when it records progress) and the
 * lesson view agree.
 *
 * @param reply The reply taught again; false when it replaces nothing.
 * @param messages The session's messages, in any order; others are ignored.
 */
export function replacesCountedReply(
  reply: TeachCountedMessage,
  messages: readonly TeachCountedMessage[]
): boolean {
  const slot = reply.replacesMessageId
  if (!slot) return false
  return messages.some(
    (message) =>
      message.id !== reply.id &&
      message.createdAt < reply.createdAt &&
      message.status === "completed" &&
      (message.id === slot || message.replacesMessageId === slot) &&
      countsItsSection(message)
  )
}

/** The fields `arrangeTeachReplacements` reads from a saved message. */
export type TeachArrangedMessage = {
  id: string
  role: string
  status: string
  content: string
  clientMessageId: string | null
  replacesMessageId: string | null
  /** The section a "teach again" asked for, or null for any other reply. */
  redoSectionId: string | null
}

/**
 * Whether a replacement has something to show in its original's place yet.
 * One being written takes the place at once; a finished or stopped one only
 * once it has written its section marker. A replacement that stopped before
 * that, finished without teaching the section, or taught a different section
 * from the one it was asked for,
 * stays at the end with its request, and the original stays shown.
 */
function replacementTakesPlace(message: TeachArrangedMessage) {
  const marker = parseTeachSectionMarker(message.content)
  // A marker for another section (or "done") means the tutor went off-course.
  if (
    marker &&
    message.redoSectionId &&
    !(marker.kind === "section" && marker.id === message.redoSectionId)
  )
    return false
  if (message.status === "running") return true
  // A finished or stopped one needs its section marker, so the outline's
  // anchor for the section moves with it.
  return marker?.kind === "section"
}

/**
 * Orders a lesson's messages for display once sections have been taught
 * again in place. A reply that replaces an earlier one is shown where that
 * one was, and neither the replaced reply nor the replacement's own request
 * is shown. The server points every replacement at the first reply in a
 * chain, so the newest replacement of a reply wins.
 *
 * @param messages The session's messages, oldest first.
 * @returns One entry per message in the original order: `show` is the message
 *   to draw in that place, or null when nothing is drawn there.
 */
export function arrangeTeachReplacements<M extends TeachArrangedMessage>(
  messages: readonly M[]
): { message: M; show: M | null }[] {
  const ids = new Set(messages.map((message) => message.id))
  const replacedBy = new Map<string, M>()
  const moved = new Set<string>()
  const hiddenRequests = new Set<string>()
  for (const message of messages) {
    // A replacement whose original isn't loaded stays where it was written.
    if (message.role !== "assistant" || !message.replacesMessageId) continue
    if (!ids.has(message.replacesMessageId) || !replacementTakesPlace(message)) continue
    replacedBy.set(message.replacesMessageId, message)
    moved.add(message.id)
    if (message.clientMessageId) hiddenRequests.add(message.clientMessageId)
  }
  return messages.map((message) => {
    if (moved.has(message.id)) return { message, show: null }
    if (
      message.role === "user" &&
      message.clientMessageId &&
      hiddenRequests.has(message.clientMessageId)
    )
      return { message, show: null }
    return { message, show: replacedBy.get(message.id) ?? message }
  })
}

/** A reply's relationship to the lesson updates, as shown beside its heading. */
export type TeachReplyUpdateLabel = "updated" | "added" | "superseded"

/**
 * Labels the replies an update affected: the first reply teaching a changed or
 * added section after the update, and the earlier version it replaced.
 *
 * @param markers Each reply's section marker, in order.
 * @param updates The lesson's update records, oldest first.
 * @returns Labels keyed by message id; replies with no label are left out.
 */
export function teachReplyUpdateLabels(
  markers: readonly TeachReplyMarker[],
  updates: readonly TeachUpdateRecord[]
): Map<string, TeachReplyUpdateLabel> {
  const labels = new Map<string, TeachReplyUpdateLabel>()
  for (const update of updates)
    for (const change of update.sections) {
      const replies = markers.filter((marker) => marker.sectionId === change.id)
      const fresh = replies.find((marker) => marker.createdAt > update.at)
      if (!fresh) continue
      labels.set(fresh.id, change.change)
      for (const reply of replies)
        if (reply.createdAt < update.at) labels.set(reply.id, "superseded")
    }
  return labels
}

/** Words the divider for one finished update. */
export function teachUpdateDividerText(record: TeachUpdateRecord): string {
  const updated = record.sections.filter((entry) => entry.change === "updated").length
  const added = record.sections.length - updated
  const files =
    record.filenames.length === 1
      ? record.filenames[0]
      : `${record.filenames.length} new files`
  const parts = [
    updated ? `${updated} section${updated === 1 ? "" : "s"} updated` : "",
    added ? `${added} section${added === 1 ? "" : "s"} added` : "",
  ].filter(Boolean)
  return `Lesson updated from ${files}. ${parts.length ? parts.join(", ") : "No sections needed changing"}.`
}
