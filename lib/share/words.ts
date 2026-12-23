/** Words what is in a shared file: the rows of the share dialog, and of the one that adds a file. */
import type { ShareContents } from "./contents.ts"
import { shareCount, shareSize, type ShareKind, type ShareManifest, type SharePart } from "./format.ts"

/** One part that can be ticked. */
export type SharePartRow = { part: SharePart; label: string; detail: string }

/** Says how much of some lessons is written, and who can write the rest. */
function writtenSoFar(lessons: ReadonlyArray<{ sections: number; written: number }>, whose: "Their" | "Your"): string {
  const sections = lessons.reduce((sum, lesson) => sum + lesson.sections, 0)
  const written = lessons.reduce((sum, lesson) => sum + lesson.written, 0)
  const missing = sections - written
  if (!missing) return sections === 1 ? "Its section is written" : `All ${sections} sections are written`
  const rest = `${whose} Blitz can write ${missing === 1 ? "the other one" : written ? "the rest" : "them"}`
  if (!written) return `The plan of ${shareCount(sections, "section")}. ${rest}`
  return `${written} of ${sections} sections written. ${rest}`
}

/** Lists counts that aren't zero, such as "8 questions, 3 cards". */
function counts(parts: ReadonlyArray<readonly [number, string]>): string {
  return parts
    .filter(([amount]) => amount)
    .map(([amount, noun]) => shareCount(amount, noun))
    .join(", ")
}

/** Names a set of recordings. */
function recordingWord(recordings: ReadonlyArray<{ kind: "podcast" | "audiobook" }>): string {
  const [first] = recordings
  return first && recordings.every(({ kind }) => kind === first.kind) ? first.kind : "recording"
}

/** Starts a sentence with a word. */
const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1)

/**
 * Lists the parts of a project or a unit that can be ticked. Parts with nothing
 * in them are left out.
 * @param contents What could be shared, with every part included.
 */
export function sharePartRows(contents: ShareContents): SharePartRow[] {
  const rows: SharePartRow[] = []
  const one = contents.kind === "unit"
  const lessons = contents.units.flatMap((unit) => unit.lesson ?? [])
  if (lessons.length)
    rows.push({
      part: "lessons",
      label: one ? "Lesson" : "Lessons",
      detail: `${one ? "" : `${shareCount(lessons.length, "lesson")}. `}${writtenSoFar(lessons, "Their")}`,
    })
  const questions = contents.units.reduce((sum, unit) => sum + unit.practice.questions, 0)
  const cards = contents.units.reduce((sum, unit) => sum + unit.practice.cards, 0)
  if (questions || cards)
    rows.push({
      part: "practice",
      label: "Practice questions and cards",
      detail: counts([
        [questions, "question"],
        [cards, "card"],
      ]),
    })
  const { exams, labs, recordings } = contents
  if (exams.length)
    rows.push({
      part: "exams",
      label: "Exams",
      detail: `${shareCount(exams.length, "paper")} with ${exams.length === 1 ? "its mark scheme" : "their mark schemes"}`,
    })
  if (labs.length)
    rows.push({
      part: "labs",
      label: one && labs.length === 1 ? `Lab: ${labs[0].title}` : "Labs",
      detail:
        one && labs.length === 1 ? "Without your saved work" : `${shareCount(labs.length, "lab")}, without your saved work`,
    })
  if (recordings.length) {
    const word = capital(recordingWord(recordings))
    rows.push({
      part: "recordings",
      label: one && recordings.length === 1 ? `${word}: ${recordings[0].title}` : `${word}s`,
      detail: `${one && recordings.length === 1 ? "The script" : shareCount(recordings.length, "script")}. Their Blitz makes the audio`,
    })
  }
  if (contents.sources.some((source) => source.textSize))
    rows.push({ part: "text", label: "Text of your course files", detail: "Lets their Blitz write what's missing" })
  const originals = contents.sources.filter((source) => source.originalSize)
  if (originals.length)
    rows.push({
      part: "originals",
      label: "Original course files",
      detail: `${shareCount(originals.length, "file")}, adds ${shareSize(originals.reduce((sum, source) => sum + source.originalSize, 0))}`,
    })
  return rows
}

/** Says what is and isn't in a file with one thing in it, or what every other file leaves out. */
export function shareSummary(contents: ShareContents): string {
  const [exam] = contents.exams
  if (contents.kind === "paper" && exam)
    return `${exam.questions === 1 ? "The question, its answer" : `The ${exam.questions} questions, their answers`} and the mark scheme. Your attempts and marks aren't included.`
  if (contents.kind === "lab")
    return "The lab itself, without your saved work. Whoever opens it runs its code on their computer."
  if (contents.kind === "recording")
    return "The script and transcript, not the audio. Their Blitz makes the audio with their own voices, so the file stays small."
  return "Your answers, progress and chats aren't included."
}

/** One line of what a received file holds. */
export type ShareContentRow = { label: string; detail: string }

/** Lists what is in a file that was opened. */
export function shareContentRows(manifest: ShareManifest): ShareContentRow[] {
  const rows: ShareContentRow[] = []
  const { units, exams, labs, recordings, sources } = manifest
  if (units.length && manifest.kind === "project")
    rows.push({ label: shareCount(units.length, "unit"), detail: units.map((unit) => unit.title).join(", ") })
  const lessons = units.flatMap((unit) => unit.lesson ?? [])
  if (lessons.length) rows.push({ label: shareCount(lessons.length, "lesson"), detail: writtenSoFar(lessons, "Your") })
  const practice = counts([
    [units.reduce((sum, unit) => sum + unit.questions, 0), "question"],
    [units.reduce((sum, unit) => sum + unit.cards, 0), "card"],
    [exams.length, "exam"],
  ])
  if (practice) rows.push({ label: practice, detail: "Ready to practise" })
  if (labs.length)
    rows.push({
      label: shareCount(labs.length, "lab"),
      detail: `Runs code from whoever made ${labs.length === 1 ? "it. Blitz asks before you open it" : "them. Blitz asks before you open one"}`,
    })
  if (recordings.length)
    rows.push({
      label: shareCount(recordings.length, recordingWord(recordings)),
      detail: `Your Blitz makes the audio from ${recordings.length === 1 ? "its script" : "their scripts"}`,
    })
  if (sources.length)
    rows.push({
      label: shareCount(sources.length, "course file"),
      detail: sources.map((source) => source.filename).join(", "),
    })
  return rows
}

/** Says in a list how much of a shared lesson is written, before it is started. */
export function receivedLessonStatus(written: number, sections: number): string {
  if (written >= sections) return "Lesson ready"
  return written ? `Lesson ready, ${written} of ${sections} sections written` : "Lesson planned"
}

/**
 * Says at the top of a shared lesson how much of it is written, and what
 * happens with the rest.
 * @param check Whether the lesson opens with a quick check, which decides what the learner needs.
 */
export function receivedLessonIntro(written: number, sections: number, check: boolean): string {
  const missing = sections - written
  const have =
    missing > 0
      ? written
        ? `${written} of ${sections} sections are written.`
        : "The lesson is planned but not written yet."
      : sections === 1
        ? "The lesson is written."
        : `All ${sections} sections are written.`
  if (!check) return missing > 0 && written ? `${have} Blitz writes the rest as you reach them.` : have
  if (missing <= 0 || !written) return `${have} The quick check shows ${sections === 1 ? "if you need it" : "which you need"}.`
  return `${have} The quick check shows if you need the other ${missing === 1 ? "one" : missing}.`
}

/** What a file is called on the button that adds it. */
export const SHARE_NOUNS: Record<ShareKind, string> = {
  project: "project",
  unit: "unit",
  paper: "exam",
  lab: "lab",
  recording: "recording",
}
