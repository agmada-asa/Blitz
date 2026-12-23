/**
 * What the share dialog can offer for one thing, and what a choice in it means.
 *
 * The dialog and the code that writes the file both go by `chosenContents`, so
 * the counts and size shown are of what is then in the file.
 */
import type { ShareKind, SharePart } from "./format.ts"

/** Names what is being shared. `id` is the project's own when that is what is shared. */
export type ShareTarget = { kind: ShareKind; projectId: string; id: string }

/** A unit with what it has to share. Sizes here and below are roughly what each adds to the file. */
export type ShareUnitContents = {
  id: string
  title: string
  lesson: { sections: number; written: number; size: number } | null
  practice: { questions: number; cards: number; size: number }
}

/** A course file. */
export type ShareSourceContents = {
  id: string
  unitIds: string[]
  /** A whole book that backs up every unit. */
  reference: boolean
  /** Zero when it has no readable text. */
  textSize: number
  /** Zero when the file itself wasn't kept. */
  originalSize: number
}

/** Everything that could go in the file. */
export type ShareContents = {
  kind: ShareKind
  title: string
  units: ShareUnitContents[]
  sources: ShareSourceContents[]
  exams: Array<{ id: string; title: string; questions: number; size: number }>
  labs: Array<{ id: string; title: string; unitId: string | null; size: number }>
  recordings: Array<{
    id: string
    title: string
    kind: "podcast" | "audiobook"
    unitId: string | null
    size: number
  }>
}

/** What someone ticked. A paper, a lab and a recording have nothing to choose. */
export type ShareChoice = { unitIds: string[]; parts: SharePart[] }

/** Narrows what could be shared to what was chosen, before counting or writing it. */
export function chosenContents(contents: ShareContents, choice: ShareChoice): ShareContents {
  if (contents.kind !== "project" && contents.kind !== "unit") return contents
  const units = new Set(choice.unitIds)
  const parts = new Set(choice.parts)
  const everyUnit = contents.units.every((unit) => units.has(unit.id))
  /** Things that belong to no unit go with the whole project only. */
  const wanted = (unitId: string | null) => (unitId ? units.has(unitId) : everyUnit)
  return {
    ...contents,
    units: contents.units
      .filter((unit) => units.has(unit.id))
      .map((unit) => ({
        ...unit,
        lesson: parts.has("lessons") ? unit.lesson : null,
        practice: parts.has("practice") ? unit.practice : { questions: 0, cards: 0, size: 0 },
      })),
    sources: contents.sources
      .filter((source) =>
        source.unitIds.length ? source.unitIds.some((id) => units.has(id)) : source.reference || everyUnit
      )
      .map((source) => ({
        ...source,
        textSize: parts.has("text") ? source.textSize : 0,
        originalSize: parts.has("originals") ? source.originalSize : 0,
      }))
      .filter((source) => source.textSize || source.originalSize),
    exams: parts.has("exams") ? contents.exams : [],
    labs: parts.has("labs") ? contents.labs.filter((lab) => wanted(lab.unitId)) : [],
    recordings: parts.has("recordings") ? contents.recordings.filter((audio) => wanted(audio.unitId)) : [],
  }
}

/** Adds up roughly how large the file will be, in bytes. */
export function contentsSize(contents: ShareContents): number {
  /** Sums one list. */
  const total = <Entry>(list: Entry[], size: (entry: Entry) => number) =>
    list.reduce((sum, entry) => sum + size(entry), 0)
  return (
    2_000 +
    total(contents.units, (unit) => 200 + (unit.lesson?.size ?? 0) + unit.practice.size) +
    total(contents.sources, (source) => source.textSize + source.originalSize) +
    total(contents.exams, (exam) => exam.size) +
    total(contents.labs, (lab) => lab.size) +
    total(contents.recordings, (recording) => recording.size)
  )
}

/** Whether a choice leaves anything in the file. */
export function hasContents(contents: ShareContents): boolean {
  return Boolean(
    contents.units.some((unit) => unit.lesson || unit.practice.questions || unit.practice.cards) ||
      contents.sources.length ||
      contents.exams.length ||
      contents.labs.length ||
      contents.recordings.length
  )
}
